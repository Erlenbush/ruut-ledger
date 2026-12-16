/**
 * Daily maintenance (cron `40 3 * * *`).
 *
 * R2 auction snapshots expire via an R2 lifecycle rule on the `auctions/`
 * prefix (7 days), configured once — not pruned in code. See docs/tasks.md.
 *
 * Phase 1: refresh `items` rows older than 30 days or still 'pending'.
 * Phase 3: roll up `inventory` to one row per day.
 */
export async function dailyMaintenance(env: Env): Promise<void> {
  const cutoff = Math.floor(Date.now() / 1000) - 30 * 86400;
  const stale = await env.DB.prepare(
    "SELECT COUNT(*) AS n FROM items WHERE fetched_at < ? OR source = 'pending'",
  )
    .bind(cutoff)
    .first<{ n: number }>();
  console.log(`maintenance: ${stale?.n ?? 0} item rows due for refresh (phase 1 implements the refresh)`);
}
