import { BlizzardClient } from "../blizzard";
import { nowSec } from "../db";
import { refreshItems, refreshRecipes } from "./metadata";

/**
 * Daily maintenance (cron `40 3 * * *`).
 * - Refresh item and recipe metadata (pending, 404s weekly, OK rows monthly).
 * - Roll inventory up to the last snapshot per character per day, older than 2 days.
 * R2 auction snapshots expire via an R2 lifecycle rule (docs/tasks.md), not code.
 */
export async function dailyMaintenance(env: Env, api = new BlizzardClient(env), now = nowSec()): Promise<void> {
  const recipes = await refreshRecipes(env, api, now, 500);
  const items = await refreshItems(env, api, now, 1500);
  const cutoff = now - 2 * 86400;
  const rolled = await env.DB.prepare(
    `DELETE FROM inventory WHERE ts < ?1 AND (character_id, ts) NOT IN (
       SELECT character_id, MAX(ts) FROM inventory WHERE ts < ?1 GROUP BY character_id, ts / 86400)`,
  )
    .bind(cutoff)
    .run();
  console.log(`maintenance: ${recipes} recipes, ${items} items refreshed; ${rolled.meta.changes ?? 0} inventory rows rolled up`);
}
