import { z } from "zod";
import { BlizzardClient, recordEndpoint, sha256Hex } from "../blizzard";
import { insertMany, nowSec, runBatched } from "../db";
import { refreshItems, refreshRecipes } from "./metadata";

/**
 * Hourly character poll (cron `5 * * * *`).
 *
 * For each endpoint: fetch → compare payload hash with the last stored one →
 * only if it changed, parse and write history, then archive the raw payload
 * to R2 and store the new hash. The hash is stored last so a failed write is
 * retried on the next poll.
 *
 * Shapes verified against spike/fixtures/ (2026-12-16). Forever has no item
 * level (D-010). Schemas are loose so extra/removed fields degrade gracefully.
 */

const Ref = z.looseObject({ id: z.number(), name: z.string().optional() });

export const ProfileSummary = z.looseObject({
  id: z.number(),
  name: z.string(),
  surname: z.string().optional(),
  level: z.number().optional(),
  experience: z.number().optional(),
  average_item_level: z.number().optional(),
  faction: z.looseObject({ type: z.string().optional(), name: z.string().optional() }).optional(),
  race: z.looseObject({ name: z.string().optional() }).optional(),
  character_class: z.looseObject({ name: z.string().optional() }).optional(),
});

export const Equipment = z.looseObject({
  equipped_items: z.array(
    z.looseObject({
      slot: z.looseObject({ type: z.string() }),
      item: z.looseObject({ id: z.number() }),
      name: z.string().optional(),
      quality: z.looseObject({ type: z.string() }).optional(),
      inventory_type: z.looseObject({ type: z.string() }).optional(),
      sell_price: z.looseObject({ value: z.number() }).optional(),
      enchantments: z.array(z.looseObject({ display_string: z.string().optional() })).optional(),
    }),
  ),
});

export const Reputations = z.looseObject({
  reputations: z.array(
    z.looseObject({
      faction: z.looseObject({ id: z.number(), name: z.string() }),
      standing: z.looseObject({ raw: z.number(), value: z.number(), max: z.number(), tier: z.number(), name: z.string() }),
    }),
  ),
});

const ProfessionEntry = z.looseObject({
  profession: z.looseObject({ id: z.number(), name: z.string() }),
  tiers: z
    .array(
      z.looseObject({
        skill_points: z.number(),
        max_skill_points: z.number(),
        known_recipes: z.array(Ref).optional(),
      }),
    )
    .default([]),
});
export const Professions = z.looseObject({
  primaries: z.array(ProfessionEntry).default([]),
  secondaries: z.array(ProfessionEntry).default([]),
});

export const QuestsCompleted = z.looseObject({
  quests: z.array(z.looseObject({ id: z.number(), name: z.string().optional() })),
});

type Ctx = { env: Env; api: BlizzardClient; charId: number; slug: string; now: number; baseline: boolean };

interface SubEndpoint<T> {
  name: string;
  path: string;
  schema: z.ZodType<T>;
  write: (ctx: Ctx, data: T) => Promise<void>;
}

const SUBS: SubEndpoint<any>[] = [
  { name: "equipment", path: "/equipment", schema: Equipment, write: writeEquipment },
  { name: "reputations", path: "/reputations", schema: Reputations, write: writeReputations },
  { name: "professions", path: "/professions", schema: Professions, write: writeProfessions },
  { name: "quests-completed", path: "/quests/completed", schema: QuestsCompleted, write: writeQuests },
];

export async function pollCharacters(env: Env, api = new BlizzardClient(env), now = nowSec()): Promise<void> {
  const slugs = env.CHARACTER_SLUGS.split(",").map((s) => s.trim()).filter(Boolean);
  for (const slug of slugs) {
    try {
      await pollCharacter(env, api, slug, now);
    } catch (e) {
      console.error(`character poll failed for ${slug}`, e);
    }
  }
  // Fill in metadata for anything new this hour (bounded; the daily job does the rest).
  await refreshRecipes(env, api, now, 50);
  await refreshItems(env, api, now, 50);
}

async function lastHash(db: D1Database, charId: number, endpoint: string): Promise<string | null> {
  const row = await db
    .prepare("SELECT hash FROM payload_hashes WHERE character_id = ? AND endpoint = ?")
    .bind(charId, endpoint)
    .first<{ hash: string }>();
  return row?.hash ?? null;
}

async function storeHash(env: Env, charId: number, slug: string, endpoint: string, raw: string, hash: string, now: number) {
  const r2Key = `characters/${slug}/${endpoint}/${now}.json`;
  await env.RAW.put(r2Key, raw, { httpMetadata: { contentType: "application/json" } });
  await env.DB.prepare(
    `INSERT INTO payload_hashes (character_id, endpoint, hash, ts, r2_key) VALUES (?1, ?2, ?3, ?4, ?5)
     ON CONFLICT(character_id, endpoint) DO UPDATE SET hash = ?3, ts = ?4, r2_key = ?5`,
  )
    .bind(charId, endpoint, hash, now, r2Key)
    .run();
  return r2Key;
}

export async function pollCharacter(env: Env, api: BlizzardClient, slug: string, now: number): Promise<void> {
  const base = `/profile/wow/character/${encodeURIComponent(slug)}`;
  const tag = `profile:${slug}`;
  const res = await api.get(base, "profile");
  await recordEndpoint(env.DB, tag, res);
  if (!res.ok) return; // 404 = privacy toggle off, below level 10, or not logged out yet

  const parsed = ProfileSummary.safeParse(res.data);
  if (!parsed.success) {
    await recordEndpoint(env.DB, tag, { ok: false, status: res.status, message: `schema: ${parsed.error.message}` });
    return;
  }
  const p = parsed.data;

  await env.DB.prepare(
    `INSERT INTO characters (id, slug, name, surname, ruleset_id, faction, class, race, first_seen, updated_at)
     VALUES (?1, ?2, ?3, ?9, ?4, ?5, ?6, ?7, ?8, ?8)
     ON CONFLICT(id) DO UPDATE SET slug = ?2, name = ?3, surname = ?9, faction = ?5, class = ?6, race = ?7, updated_at = ?8`,
  )
    .bind(p.id, slug, p.name, Number(env.RULESET_ID), p.faction?.type ?? env.FACTION, p.character_class?.name ?? null, p.race?.name ?? null, now, p.surname ?? null)
    .run();

  const hash = await sha256Hex(res.raw);
  if ((await lastHash(env.DB, p.id, "summary")) !== hash) {
    const r2Key = await storeHash(env, p.id, slug, "summary", res.raw, hash, now);
    await env.DB.prepare(
      `INSERT OR REPLACE INTO char_snapshots (character_id, ts, level, experience, avg_item_level, payload_hash, r2_key)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
      .bind(p.id, now, p.level ?? null, p.experience ?? null, p.average_item_level ?? null, hash, r2Key)
      .run();
  }

  for (const sub of SUBS) {
    const tagSub = `profile:${slug}:${sub.name}`;
    const r = await api.get(base + sub.path, "profile");
    await recordEndpoint(env.DB, tagSub, r);
    if (!r.ok) continue;
    const h = await sha256Hex(r.raw);
    const prev = await lastHash(env.DB, p.id, sub.name);
    if (prev === h) continue;
    const data = sub.schema.safeParse(r.data);
    if (!data.success) {
      await recordEndpoint(env.DB, tagSub, { ok: false, status: r.status, message: `schema: ${data.error.message}` });
      continue;
    }
    try {
      await sub.write({ env, api, charId: p.id, slug, now, baseline: prev === null }, data.data);
      await storeHash(env, p.id, slug, sub.name, r.raw, h, now);
    } catch (e) {
      console.error(`${tagSub}: write failed`, e);
      await recordEndpoint(env.DB, tagSub, { ok: false, status: r.status, message: `write: ${String(e)}` });
    }
  }
}

// ---------------------------------------------------------------- writers

async function writeEquipment(ctx: Ctx, data: z.infer<typeof Equipment>) {
  const { env, charId, now } = ctx;
  const { results: open } = await env.DB.prepare(
    "SELECT slot, item_id, enchant FROM equipment WHERE character_id = ? AND valid_to IS NULL",
  )
    .bind(charId)
    .all<{ slot: string; item_id: number; enchant: string | null }>();
  const current = new Map(open.map((r) => [r.slot, r]));

  const stmts: D1PreparedStatement[] = [];
  const seen = new Set<string>();
  for (const it of data.equipped_items) {
    const slot = it.slot.type;
    seen.add(slot);
    const enchant = it.enchantments?.map((e) => e.display_string).filter(Boolean).join("; ") || null;
    const prev = current.get(slot);
    if (prev && prev.item_id === it.item.id && prev.enchant === enchant) continue;
    if (prev) {
      stmts.push(
        env.DB.prepare("UPDATE equipment SET valid_to = ? WHERE character_id = ? AND slot = ? AND valid_to IS NULL").bind(now, charId, slot),
      );
    }
    stmts.push(
      env.DB.prepare("INSERT OR REPLACE INTO equipment (character_id, slot, item_id, enchant, valid_from, valid_to) VALUES (?, ?, ?, ?, ?, NULL)").bind(
        charId, slot, it.item.id, enchant, now,
      ),
    );
  }
  for (const slot of current.keys()) {
    if (!seen.has(slot)) {
      stmts.push(
        env.DB.prepare("UPDATE equipment SET valid_to = ? WHERE character_id = ? AND slot = ? AND valid_to IS NULL").bind(now, charId, slot),
      );
    }
  }

  // Seed item metadata from the payload; never overwrite data from the item endpoint.
  stmts.push(
    ...insertMany(
      env.DB,
      "INSERT INTO items (item_id, name, quality, slot, sell_price, source, api_status, fetched_at)",
      data.equipped_items.map((it) => [
        it.item.id, it.name ?? null, it.quality?.type ?? null, it.inventory_type?.type ?? null, it.sell_price?.value ?? null, "profile", "pending", 0,
      ]),
      `ON CONFLICT(item_id) DO UPDATE SET name = COALESCE(excluded.name, items.name), quality = COALESCE(excluded.quality, items.quality),
         slot = COALESCE(excluded.slot, items.slot), sell_price = COALESCE(items.sell_price, excluded.sell_price),
         source = CASE WHEN items.source = 'blizzard' THEN items.source ELSE 'profile' END
       WHERE items.source <> 'blizzard'`,
    ),
  );
  await runBatched(env.DB, stmts);
}

async function writeReputations(ctx: Ctx, data: z.infer<typeof Reputations>) {
  const { env, charId, now } = ctx;
  const { results } = await env.DB.prepare(
    `SELECT r.faction_id, r.raw, r.tier FROM reputation_history r
     JOIN (SELECT faction_id, MAX(ts) AS ts FROM reputation_history WHERE character_id = ?1 GROUP BY faction_id) l
       ON l.faction_id = r.faction_id AND l.ts = r.ts
     WHERE r.character_id = ?1`,
  )
    .bind(charId)
    .all<{ faction_id: number; raw: number; tier: number }>();
  const last = new Map(results.map((r) => [r.faction_id, r]));
  const rows = data.reputations
    .filter((r) => {
      const l = last.get(r.faction.id);
      return !l || l.raw !== r.standing.raw || l.tier !== r.standing.tier;
    })
    .map((r) => [charId, r.faction.id, r.faction.name, r.standing.name, r.standing.tier, r.standing.raw, r.standing.value, r.standing.max, now]);
  await runBatched(
    env.DB,
    insertMany(env.DB, "INSERT OR REPLACE INTO reputation_history (character_id, faction_id, faction_name, standing, tier, raw, value, max, ts)", rows),
  );
}

async function writeProfessions(ctx: Ctx, data: z.infer<typeof Professions>) {
  const { env, charId, now, baseline } = ctx;
  const { results } = await env.DB.prepare(
    `SELECT p.profession_id, p.skill, p.max_skill FROM profession_history p
     JOIN (SELECT profession_id, MAX(ts) AS ts FROM profession_history WHERE character_id = ?1 GROUP BY profession_id) l
       ON l.profession_id = p.profession_id AND l.ts = p.ts
     WHERE p.character_id = ?1`,
  )
    .bind(charId)
    .all<{ profession_id: number; skill: number; max_skill: number }>();
  const last = new Map(results.map((r) => [r.profession_id, r]));

  const skillRows: unknown[][] = [];
  const recipeRows: unknown[][] = [];
  const recipeStubs: unknown[][] = [];
  for (const [kind, list] of [["primary", data.primaries], ["secondary", data.secondaries]] as const) {
    for (const prof of list) {
      // Forever professions have one tier; take the highest skill if several appear.
      const skill = Math.max(0, ...prof.tiers.map((t) => t.skill_points));
      const max = Math.max(0, ...prof.tiers.map((t) => t.max_skill_points));
      const l = last.get(prof.profession.id);
      if (!l || l.skill !== skill || l.max_skill !== max) {
        skillRows.push([charId, prof.profession.id, prof.profession.name, kind, skill, max, now]);
      }
      for (const t of prof.tiers) {
        for (const r of t.known_recipes ?? []) {
          recipeRows.push([charId, r.id, prof.profession.id, baseline ? 0 : now]);
          recipeStubs.push([r.id, r.name ?? `Recipe ${r.id}`, "pending", 0]);
        }
      }
    }
  }
  await runBatched(env.DB, [
    ...insertMany(env.DB, "INSERT OR REPLACE INTO profession_history (character_id, profession_id, name, kind, skill, max_skill, ts)", skillRows),
    ...insertMany(env.DB, "INSERT OR IGNORE INTO character_recipes (character_id, recipe_id, profession_id, first_seen_ts)", recipeRows),
    ...insertMany(env.DB, "INSERT OR IGNORE INTO recipes (recipe_id, name, status, fetched_at)", recipeStubs),
  ]);
}

async function writeQuests(ctx: Ctx, data: z.infer<typeof QuestsCompleted>) {
  const { env, charId, now, baseline } = ctx;
  await runBatched(env.DB, [
    ...insertMany(
      env.DB,
      "INSERT OR IGNORE INTO quest_completions (character_id, quest_id, first_seen_ts)",
      data.quests.map((q) => [charId, q.id, baseline ? 0 : now]),
    ),
    ...insertMany(
      env.DB,
      "INSERT INTO quests (quest_id, name)",
      data.quests.filter((q) => q.name).map((q) => [q.id, q.name!]),
      "ON CONFLICT(quest_id) DO UPDATE SET name = excluded.name",
    ),
  ]);
}
