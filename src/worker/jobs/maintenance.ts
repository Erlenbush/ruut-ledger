import { BlizzardClient } from "../blizzard";
import { nowSec } from "../db";
import { refreshItems, refreshRecipes } from "./metadata";

/**
 * Daily maintenance (cron `40 3 * * *`).
 * - Refresh item and recipe metadata (pending, 404s weekly, OK rows monthly).
 * - Roll inventory up to the last snapshot per character, container and day, older than 2 days.
 * R2 auction snapshots expire via an R2 lifecycle rule (docs/tasks.md), not code.
 */
export async function dailyMaintenance(env: Env, api = new BlizzardClient(env), now = nowSec()): Promise<void> {
  const recipes = await refreshRecipes(env, api, now, 500);
  const items = await refreshItems(env, api, now, 1500);
  const cutoff = now - 2 * 86400;
  // Keep the last snapshot per character, container and UTC day; drop the rest and their rows.
  const db = env.DB;
  const [snaps, rows] = await db.batch([
    db.prepare(
      `DELETE FROM inventory_snapshots WHERE ts < ?1 AND (character_id, container, ts) NOT IN (
         SELECT character_id, container, MAX(ts) FROM inventory_snapshots WHERE ts < ?1 GROUP BY character_id, container, ts / 86400)`,
    ).bind(cutoff),
    db.prepare(
      `DELETE FROM inventory WHERE ts < ?1 AND (character_id, container, ts) NOT IN (
         SELECT character_id, container, ts FROM inventory_snapshots)`,
    ).bind(cutoff),
  ]);
  console.log(
    `maintenance: ${recipes} recipes, ${items} items refreshed; inventory rolled up (${snaps!.meta.changes ?? 0} snapshots, ${rows!.meta.changes ?? 0} rows)`,
  );
}
