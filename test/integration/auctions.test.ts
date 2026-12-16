import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { enqueueAuctionHouses, processAuctionHouse, trackedItemIds } from "../../src/worker/jobs/auctions";
import { pollCharacters } from "../../src/worker/jobs/characters";
import { characterRoutes, createTestEnv, fakeApi, fixture } from "./harness";

let t: Awaited<ReturnType<typeof createTestEnv>>;
const HOUR = 1_800_003_600;

beforeAll(async () => {
  t = await createTestEnv();
  const { api } = fakeApi(t.env, characterRoutes());
  await pollCharacters(t.env, api, HOUR - 100);
  const { refreshRecipes } = await import("../../src/worker/jobs/metadata");
  await refreshRecipes(t.env, api, HOUR - 50, 500);
}, 60_000);
afterAll(() => t?.dispose());

describe("auction pipeline", () => {
  it("tracks equipped items plus known recipes' reagents and outputs", async () => {
    const tracked = await trackedItemIds(t.env.DB);
    expect(tracked.has(10041)).toBe(true); // equipped circlet
    expect(tracked.has(2447)).toBe(true); // Peacebloom, reagent of Minor Discolored Healing Potion
    expect(tracked.has(4596)).toBe(true); // the potion itself
  });

  it("enqueues one job per Alliance house, or only pinned ids", async () => {
    const routes = new Map([["/data/wow/ruleset/1/auctions/", () => fixture("auctions-index").body]]);
    const { api, calls } = fakeApi(t.env, routes);
    await enqueueAuctionHouses(t.env, api, HOUR + 1200);
    expect(calls).toContain("/data/wow/ruleset/1/auctions/"); // trailing slash preserved
    expect(t.sent.map((m: any) => m.body.houseId).sort()).toEqual([110, 111, 112, 119, 123]);
    expect(new Set(t.sent.map((m: any) => m.body.hour))).toEqual(new Set([HOUR]));

    t.sent.length = 0;
    await enqueueAuctionHouses({ ...t.env, AUCTION_HOUSE_IDS: "111" }, api, HOUR + 1200);
    expect(t.sent.map((m: any) => m.body.houseId)).toEqual([111]);
  });

  it("aggregates a house into price_hourly for tracked items only and archives raw", async () => {
    const items = {
      _links: {},
      id: 111,
      name: "Alliance Auction House",
      auctions: [
        { id: 1, item: { id: 10041 }, buyout: 50000, quantity: 1 },
        { id: 2, item: { id: 10041 }, buyout: 40000, quantity: 1 },
        { id: 3, item: { id: 123456 }, buyout: 1, quantity: 1 }, // untracked
      ],
    };
    const commodities = {
      _links: {},
      auctions: [
        { id: 4, item: { id: 2447 }, unit_price: 30, quantity: 20 },
        { id: 5, item: { id: 2447 }, unit_price: 25, quantity: 2 },
      ],
    };
    const routes = new Map<string, () => unknown>([
      ["/data/wow/ruleset/1/auctions/111", () => items],
      ["/data/wow/ruleset/1/auctions/111/commodities", () => commodities],
    ]);
    const { api } = fakeApi(t.env, routes);
    await processAuctionHouse(t.env, { houseId: 111, houseName: "Alliance Auction House", hour: HOUR }, api);

    const { results } = await t.env.DB.prepare("SELECT item_id, min_buyout, p10, median, quantity FROM price_hourly WHERE house_id = 111 ORDER BY item_id").all();
    expect(results).toEqual([
      { item_id: 2447, min_buyout: 25, p10: 30, median: 30, quantity: 22 }, // 2 of 22 units at 25 is below the 10th percentile
      { item_id: 10041, min_buyout: 40000, p10: 40000, median: 40000, quantity: 2 },
    ]);
    const obj = await t.env.RAW.get(`auctions/111/${HOUR}-items.json.gz`);
    expect(obj).not.toBeNull();
    const text = await new Response(obj!.body.pipeThrough(new DecompressionStream("gzip"))).text();
    expect(JSON.parse(text).auctions).toHaveLength(3);
  });

  it("re-running the same hour replaces rather than duplicates", async () => {
    const routes = new Map<string, () => unknown>([
      ["/data/wow/ruleset/1/auctions/111", () => ({ auctions: [{ id: 9, item: { id: 10041 }, buyout: 1000, quantity: 1 }] })],
      ["/data/wow/ruleset/1/auctions/111/commodities", () => ({ _links: {} })],
    ]);
    const { api } = fakeApi(t.env, routes);
    await processAuctionHouse(t.env, { houseId: 111, houseName: "x", hour: HOUR }, api);
    const { results } = await t.env.DB.prepare("SELECT COUNT(*) AS n, MIN(min_buyout) AS m FROM price_hourly WHERE house_id = 111 AND item_id = 10041").all();
    expect(results[0]).toEqual({ n: 1, m: 1000 });
  });
});
