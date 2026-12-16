import { z } from "zod";
import { BlizzardClient, recordEndpoint, sha256Hex } from "../blizzard";

/**
 * Hourly character poll (cron `5 * * * *`).
 *
 * Phase-0 scaffold: stores the profile summary as a snapshot when its hash
 * changes. Sub-endpoint diffing (equipment, reputations, professions, quests)
 * is phase 1 and is written against the phase-0 fixtures, not guessed shapes.
 *
 * Shape verified against spike/fixtures/character-summary.json (2026-12-16).
 * Forever returns NO average/equipped item level; avg_item_level stays NULL
 * until phase 1 computes it from item metadata (docs/phase0-findings.md).
 * Fields stay optional so a later shape change degrades instead of failing.
 */
export const ProfileSummary = z.looseObject({
  id: z.number(),
  name: z.string(),
  surname: z.string().optional(),
  level: z.number().optional(),
  average_item_level: z.number().optional(),
  equipped_item_level: z.number().optional(),
  faction: z.looseObject({ type: z.string().optional(), name: z.string().optional() }).optional(),
  race: z.looseObject({ name: z.string().optional() }).optional(),
  character_class: z.looseObject({ name: z.string().optional() }).optional(),
});

export async function pollCharacters(env: Env): Promise<void> {
  const api = new BlizzardClient(env);
  const slugs = env.CHARACTER_SLUGS.split(",").map((s) => s.trim()).filter(Boolean);
  for (const slug of slugs) {
    try {
      await pollCharacter(env, api, slug);
    } catch (e) {
      console.error(`character poll failed for ${slug}`, e);
    }
  }
}

async function pollCharacter(env: Env, api: BlizzardClient, slug: string): Promise<void> {
  const endpoint = `profile:${slug}`;
  const res = await api.get(`/profile/wow/character/${encodeURIComponent(slug)}`, "profile");
  await recordEndpoint(env.DB, endpoint, res);
  if (!res.ok) return; // 404 = privacy toggle off, below level 10, or not logged out yet

  const parsed = ProfileSummary.safeParse(res.data);
  if (!parsed.success) {
    await recordEndpoint(env.DB, endpoint, { ok: false, status: res.status, message: `schema: ${parsed.error.message}` });
    return;
  }
  const p = parsed.data;
  const now = Math.floor(Date.now() / 1000);
  const hash = await sha256Hex(res.raw);

  const last = await env.DB.prepare(
    "SELECT payload_hash FROM char_snapshots WHERE character_id = ? ORDER BY ts DESC LIMIT 1",
  )
    .bind(p.id)
    .first<{ payload_hash: string }>();

  await env.DB.prepare(
    `INSERT INTO characters (id, slug, name, surname, ruleset_id, faction, class, race, first_seen, updated_at)
     VALUES (?1, ?2, ?3, ?9, ?4, ?5, ?6, ?7, ?8, ?8)
     ON CONFLICT(id) DO UPDATE SET slug = ?2, name = ?3, surname = ?9, faction = ?5, class = ?6, race = ?7, updated_at = ?8`,
  )
    .bind(p.id, slug, p.name, Number(env.RULESET_ID), p.faction?.type ?? env.FACTION, p.character_class?.name ?? null, p.race?.name ?? null, now, p.surname ?? null)
    .run();

  if (last?.payload_hash === hash) return;

  const r2Key = `characters/${slug}/profile/${now}.json`;
  await env.RAW.put(r2Key, res.raw, { httpMetadata: { contentType: "application/json" } });
  await env.DB.prepare(
    `INSERT INTO char_snapshots (character_id, ts, level, avg_item_level, payload_hash, r2_key)
     VALUES (?, ?, ?, ?, ?, ?)`,
  )
    .bind(p.id, now, p.level ?? null, p.average_item_level ?? null, hash, r2Key)
    .run();
}
