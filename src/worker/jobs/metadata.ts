import { z } from "zod";
import type { BlizzardClient } from "../blizzard";
import { insertMany, runBatched } from "../db";

/**
 * Item and recipe metadata from the static namespace.
 * ~25–40% of item ids 404 on Forever (docs/phase0-findings.md); those keep the
 * name/quality seeded from equipment or recipe payloads and are retried weekly.
 */

const DAY = 86400;

const Item = z.looseObject({
  id: z.number(),
  name: z.string(),
  quality: z.looseObject({ type: z.string() }).optional(),
  level: z.number().optional(),
  inventory_type: z.looseObject({ type: z.string() }).optional(),
  purchase_price: z.number().optional(),
  sell_price: z.number().optional(),
});
const Media = z.looseObject({ assets: z.array(z.looseObject({ key: z.string(), value: z.string() })) });

export const Recipe = z.looseObject({
  id: z.number(),
  name: z.string(),
  crafted_item: z.looseObject({ id: z.number(), name: z.string().optional() }).optional(),
  crafted_quantity: z.looseObject({ value: z.number().optional(), minimum: z.number().optional() }).optional(),
  reagents: z
    .array(z.looseObject({ reagent: z.looseObject({ id: z.number(), name: z.string().optional() }), quantity: z.number() }))
    .default([]),
});

export async function refreshItems(env: Env, api: BlizzardClient, now: number, limit: number): Promise<number> {
  const { results } = await env.DB.prepare(
    `SELECT item_id FROM items
     WHERE api_status = 'pending'
        OR (api_status = 'missing' AND fetched_at < ?1)
        OR (api_status = 'ok' AND fetched_at < ?2)
     ORDER BY api_status = 'pending' DESC, fetched_at
     LIMIT ?3`,
  )
    .bind(now - 7 * DAY, now - 30 * DAY, limit)
    .all<{ item_id: number }>();

  let done = 0;
  for (const { item_id } of results) {
    const r = await api.get(`/data/wow/item/${item_id}`, "static");
    if (r.status === 404) {
      await env.DB.prepare("UPDATE items SET api_status = 'missing', fetched_at = ? WHERE item_id = ?").bind(now, item_id).run();
      done++;
      continue;
    }
    if (!r.ok) continue; // transient: leave pending
    const it = Item.safeParse(r.data);
    if (!it.success) continue;
    let icon: string | null = null;
    const m = await api.get(`/data/wow/media/item/${item_id}`, "static");
    if (m.ok) {
      const media = Media.safeParse(m.data);
      icon = media.success ? (media.data.assets.find((a) => a.key === "icon")?.value ?? null) : null;
    }
    const d = it.data;
    await env.DB.prepare(
      `UPDATE items SET name = ?, quality = ?, slot = COALESCE(?, slot), item_level = ?, icon = COALESCE(?, icon),
         purchase_price = ?, sell_price = ?, source = 'blizzard', api_status = 'ok', fetched_at = ?
       WHERE item_id = ?`,
    )
      .bind(d.name, d.quality?.type ?? null, d.inventory_type?.type ?? null, d.level ?? null, icon, d.purchase_price ?? null, d.sell_price ?? null, now, item_id)
      .run();
    done++;
  }
  return done;
}

export async function refreshRecipes(env: Env, api: BlizzardClient, now: number, limit: number): Promise<number> {
  const { results } = await env.DB.prepare(
    `SELECT recipe_id FROM recipes
     WHERE status = 'pending' OR (status = 'missing' AND fetched_at < ?1) OR (status = 'ok' AND fetched_at < ?2)
     ORDER BY status = 'pending' DESC, fetched_at LIMIT ?3`,
  )
    .bind(now - 7 * DAY, now - 30 * DAY, limit)
    .all<{ recipe_id: number }>();

  let done = 0;
  for (const { recipe_id } of results) {
    const r = await api.get(`/data/wow/recipe/${recipe_id}`, "static");
    if (r.status === 404) {
      await env.DB.prepare("UPDATE recipes SET status = 'missing', fetched_at = ? WHERE recipe_id = ?").bind(now, recipe_id).run();
      done++;
      continue;
    }
    if (!r.ok) continue;
    const parsed = Recipe.safeParse(r.data);
    if (!parsed.success) continue;
    await runBatched(env.DB, recipeStatements(env.DB, parsed.data, now));
    done++;
  }
  return done;
}

export function recipeStatements(db: D1Database, rc: z.infer<typeof Recipe>, now: number): D1PreparedStatement[] {
  const qty = rc.crafted_quantity?.value ?? rc.crafted_quantity?.minimum ?? (rc.crafted_item ? 1 : null);
  const itemStubs = [
    ...rc.reagents.map((x) => [x.reagent.id, x.reagent.name ?? null, "recipe", "pending", 0]),
    ...(rc.crafted_item ? [[rc.crafted_item.id, rc.crafted_item.name ?? null, "recipe", "pending", 0]] : []),
  ];
  return [
    db
      .prepare(
        `INSERT INTO recipes (recipe_id, name, crafted_item_id, crafted_qty, status, fetched_at) VALUES (?1, ?2, ?3, ?4, 'ok', ?5)
         ON CONFLICT(recipe_id) DO UPDATE SET name = ?2, crafted_item_id = ?3, crafted_qty = ?4, status = 'ok', fetched_at = ?5`,
      )
      .bind(rc.id, rc.name, rc.crafted_item?.id ?? null, qty, now),
    db.prepare("DELETE FROM recipe_reagents WHERE recipe_id = ?").bind(rc.id),
    ...insertMany(db, "INSERT OR REPLACE INTO recipe_reagents (recipe_id, item_id, quantity)", rc.reagents.map((x) => [rc.id, x.reagent.id, x.quantity])),
    ...insertMany(
      db,
      "INSERT INTO items (item_id, name, source, api_status, fetched_at)",
      itemStubs,
      "ON CONFLICT(item_id) DO UPDATE SET name = COALESCE(items.name, excluded.name)",
    ),
  ];
}
