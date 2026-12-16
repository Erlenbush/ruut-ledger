import JSONParser from "@streamparser/json/jsonparser.js";
import { z } from "zod";
import { AuctionAggregator } from "../../shared/auctionAggregate";
import { BlizzardClient, recordEndpoint } from "../blizzard";

/**
 * Auctions: cron `20 * * * *` discovers houses and enqueues one message per
 * matching house; the queue consumer (max_batch_size 1, max_concurrency 1)
 * fetches and aggregates each house in its own invocation.
 *
 * Why a queue, not "one house per cron run": a single hourly cron would
 * refresh each of 5 houses only every 5 hours, missing the ~1 h freshness
 * target. See docs/decisions.md (D-002).
 */

export interface AuctionJob {
  houseId: number;
  houseName: string;
  hour: number; // epoch seconds truncated to the hour the fan-out ran
}

// Verified: spike/fixtures/auctions-index.json (2026-12-16).
export const HouseIndex = z.looseObject({
  auctions: z.array(z.looseObject({ id: z.number(), name: z.string() })),
});

// Per-listing fields, verified against phase 0 samples: item houses use
// `buyout` (stack total), commodities use `unit_price`. No `bid` seen.
// An empty house omits the `auctions` key entirely (house 112).
const Listing = z.looseObject({
  item: z.looseObject({ id: z.number() }),
  quantity: z.number(),
  buyout: z.number().optional(),
  unit_price: z.number().optional(),
});

/**
 * Feed every listing in an auction response body into the aggregator without
 * materializing the whole document. Throws on malformed or truncated JSON, so
 * a cut-off response fails the job (and is retried) instead of storing
 * partial prices.
 */
export async function streamListings(body: ReadableStream<Uint8Array>, agg: AuctionAggregator): Promise<{ bad: number }> {
  const parser = new JSONParser({ paths: ["$.auctions.*"], keepStack: false });
  let bad = 0;
  parser.onValue = ({ value }) => {
    const l = Listing.safeParse(value);
    if (!l.success) {
      bad++;
      return;
    }
    const { item, quantity, buyout, unit_price } = l.data;
    agg.add({ itemId: item.id, quantity, buyout: buyout ?? (unit_price != null ? unit_price * quantity : null) });
  };
  const reader = body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parser.write(value);
  }
  // The parser auto-ends when the top-level value closes; end() again throws.
  // If it has NOT ended here, end() throws for the truncated document.
  if (!parser.isEnded) parser.end();
  return { bad };
}

export async function enqueueAuctionHouses(env: Env, api = new BlizzardClient(env), now = Math.floor(Date.now() / 1000)): Promise<void> {
  const res = await api.get(`/data/wow/ruleset/${env.RULESET_ID}/auctions/`, "dynamic");
  await recordEndpoint(env.DB, "auctions:index", res);
  if (!res.ok) return;
  const parsed = HouseIndex.safeParse(res.data);
  if (!parsed.success) {
    await recordEndpoint(env.DB, "auctions:index", { ok: false, status: res.status, message: `schema: ${parsed.error.message}` });
    return;
  }

  const hour = now - (now % 3600);
  const match = new RegExp(env.AUCTION_HOUSE_MATCH, "i");

  const upserts = parsed.data.auctions.map((h) =>
    env.DB.prepare(
      `INSERT INTO auction_houses (house_id, name, faction, seen_at) VALUES (?1, ?2, ?3, ?4)
       ON CONFLICT(house_id) DO UPDATE SET name = ?2, faction = ?3, seen_at = ?4`,
    ).bind(h.id, h.name, match.test(h.name) ? env.FACTION : null, now),
  );
  if (upserts.length) await env.DB.batch(upserts);

  // AUCTION_HOUSE_IDS (D-009) pins exact houses; otherwise match by name.
  const pinned = new Set((env.AUCTION_HOUSE_IDS ?? "").split(",").map((s) => Number(s.trim())).filter(Boolean));
  const jobs = parsed.data.auctions
    .filter((h) => (pinned.size ? pinned.has(h.id) : match.test(h.name)))
    .map((h) => ({ body: { houseId: h.id, houseName: h.name, hour } satisfies AuctionJob }));
  if (jobs.length === 0) {
    console.warn(`no auction house matched /${env.AUCTION_HOUSE_MATCH}/i`, parsed.data.auctions.map((h) => h.name));
    return;
  }
  await env.AUCTION_QUEUE.sendBatch(jobs);
}

/** Items worth storing prices for: watchlist + equipped + latest bags + known recipes' reagents and outputs. */
export async function trackedItemIds(db: D1Database): Promise<Set<number>> {
  const { results } = await db
    .prepare(
      `SELECT item_id FROM watchlist
       UNION SELECT item_id FROM equipment WHERE valid_to IS NULL
       UNION SELECT rr.item_id FROM recipe_reagents rr JOIN character_recipes cr ON cr.recipe_id = rr.recipe_id
       UNION SELECT r.crafted_item_id FROM recipes r JOIN character_recipes cr ON cr.recipe_id = r.recipe_id
         WHERE r.crafted_item_id IS NOT NULL
       UNION SELECT i.item_id FROM inventory i
         JOIN (SELECT character_id, MAX(ts) AS ts FROM inventory GROUP BY character_id) latest
           ON latest.character_id = i.character_id AND latest.ts = i.ts`,
    )
    .all<{ item_id: number }>();
  return new Set(results.map((r) => r.item_id));
}

export async function processAuctionHouse(env: Env, job: AuctionJob, api = new BlizzardClient(env)): Promise<void> {
  const tracked = await trackedItemIds(env.DB);
  const agg = new AuctionAggregator(tracked);
  const base = `/data/wow/ruleset/${env.RULESET_ID}/auctions/${job.houseId}`;

  for (const [suffix, label] of [["", "items"], ["/commodities", "commodities"]] as const) {
    const endpoint = `auctions:${job.houseId}:${label}`;
    const res = await api.fetchRaw(base + suffix, "dynamic");
    if (!res.ok || !res.body) {
      await recordEndpoint(env.DB, endpoint, { ok: false, status: res.status, message: (await res.text()).slice(0, 500) });
      continue;
    }

    // Stream once: one branch is parsed listing-by-listing, the other is
    // gzipped to R2 for re-parsing if an aggregation bug shows up.
    const [toParse, toArchive] = res.body.tee();
    const archived = new Response(toArchive.pipeThrough(new CompressionStream("gzip"))).arrayBuffer();

    const { bad } = await streamListings(toParse, agg);

    await env.RAW.put(`auctions/${job.houseId}/${job.hour}-${label}.json.gz`, await archived, {
      httpMetadata: { contentType: "application/json", contentEncoding: "gzip" },
    });
    await recordEndpoint(env.DB, endpoint, { ok: true, status: res.status });
    if (bad) console.warn(`${endpoint}: ${bad} listings failed schema`);
  }

  const rows = agg.results().map((r) =>
    env.DB.prepare(
      `INSERT OR REPLACE INTO price_hourly (house_id, item_id, hour, min_buyout, p10, median, quantity)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).bind(job.houseId, r.itemId, job.hour, r.minBuyout, r.p10, r.median, r.quantity),
  );
  for (let i = 0; i < rows.length; i += 500) await env.DB.batch(rows.slice(i, i + 500));
  console.log(`house ${job.houseId} (${job.houseName}): ${agg.seen} listings, ${rows.length} tracked items stored`);
  // Phase 4: evaluate watchlist rules for this house and send Web Push.
}
