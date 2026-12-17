import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { CharacterDetail, ItemDetail, ProfitResponse, WatchRow } from "../../src/shared/api";
import worker from "../../src/worker/index";
import { enqueueAuctionHouses, processAuctionHouse } from "../../src/worker/jobs/auctions";
import { pollCharacters } from "../../src/worker/jobs/characters";
import { refreshItems, refreshRecipes } from "../../src/worker/jobs/metadata";
import { characterRoutes, createTestEnv, fakeApi, fixture } from "./harness";

let t: Awaited<ReturnType<typeof createTestEnv>>;
let env: Env;
const now = Math.floor(Date.now() / 1000);
const HOUR = now - (now % 3600);

async function call<T = unknown>(path: string, init?: RequestInit): Promise<{ status: number; body: T }> {
  const res = await worker.fetch!(new Request(`http://localhost${path}`, init) as any, env, {} as ExecutionContext);
  return { status: res.status, body: (await res.json()) as T };
}

beforeAll(async () => {
  t = await createTestEnv();
  env = { ...t.env, DEV_BYPASS_ACCESS: "1" };
  const routes = characterRoutes();
  routes.set("/data/wow/ruleset/1/auctions/", () => fixture("auctions-index").body);
  // House 111: Minor Discolored Healing Potion (4596) and its reagents.
  routes.set("/data/wow/ruleset/1/auctions/111", () => ({ auctions: [{ id: 1, item: { id: 4596 }, buyout: 500, quantity: 5 }] }));
  routes.set("/data/wow/ruleset/1/auctions/111/commodities", () => ({
    auctions: [
      { id: 2, item: { id: 2447 }, unit_price: 20, quantity: 50 }, // Peacebloom
      { id: 3, item: { id: 730 }, unit_price: 30, quantity: 10 }, // Murloc Eye
      { id: 4, item: { id: 3371 }, unit_price: 5, quantity: 10 }, // Empty Vial
    ],
  }));
  const { api } = fakeApi(env, routes);
  await pollCharacters(env, api, now - 7200);
  await refreshRecipes(env, api, now - 7100, 500);
  await refreshItems(env, api, now - 7000, 5000);
  await enqueueAuctionHouses(env, api, HOUR + 1200);
  await processAuctionHouse(env, { houseId: 111, houseName: "Alliance Auction House", hour: HOUR }, api);
}, 120_000);
afterAll(() => t?.dispose());

describe("API", () => {
  it("rejects requests without Access outside localhost bypass", async () => {
    const res = await worker.fetch!(new Request("https://ledger.example.com/api/characters") as any, t.env, {} as ExecutionContext);
    expect(res.status).toBe(403);
  });

  it("lists characters", async () => {
    const { body } = await call<{ slug: string; level: number }[]>("/api/characters");
    expect(body).toEqual([expect.objectContaining({ slug: "ruut-kit", level: 51 })]);
  });

  it("returns the character dashboard payload", async () => {
    const { status, body } = await call<CharacterDetail>("/api/characters/ruut-kit");
    expect(status).toBe(200);
    expect(body.character.name).toBe("Ruut");
    expect(body.gear).toHaveLength(18);
    expect(body.gear.find((g) => g.slot === "HEAD")).toMatchObject({ item_id: 10041, name: "Dreamweave Circlet", quality: "RARE", item_level: 50 });
    expect(body.reputations).toHaveLength(14);
    expect(body.reputations[0]!.series.length).toBeGreaterThan(0);
    expect(body.professions.map((p) => p.name)).toContain("Alchemy");
    expect(body.professions.find((p) => p.name === "Alchemy")).toMatchObject({ skill: 300, max_skill: 300, recipes: 47 });
    expect(body.questCount).toBe(686);
    expect(body.recentQuests).toEqual([]); // baseline import is not "recent"
    expect(body.levelSeries).toEqual([{ ts: now - 7200, v: 51 }]);
    expect(body.lastPolled).toBeGreaterThan(0);
  });

  it("404s unknown characters", async () => {
    expect((await call("/api/characters/nobody")).status).toBe(404);
  });

  it("computes recipe profit at the default (busiest) house", async () => {
    const { body } = await call<ProfitResponse>("/api/profit");
    expect(body.house).toBe(111);
    expect(body.hour).toBe(HOUR);
    const potion = body.rows.find((r) => r.recipeId === 2907)!;
    // cost 5 + 20 + 30 = 55; value floor(100 * 0.95) = 95; profit 40
    expect(potion).toMatchObject({ cost: 55, value: 95, profit: 40, craftedName: "Minor Discolored Healing Potion", profession: "Alchemy" });
    expect(body.rows[0]!.recipeId).toBe(2907); // only fully priced recipe sorts first
  });

  it("searches items and returns price history", async () => {
    const { body: found } = await call<{ item_id: number }[]>("/api/items?q=peace");
    expect(found.map((f) => f.item_id)).toContain(2447);
    const { body } = await call<ItemDetail>("/api/items/2447");
    expect(body.latest).toEqual([expect.objectContaining({ house_id: 111, p10: 20, quantity: 50 })]);
    expect(body.history).toHaveLength(1);
  });

  it("escapes LIKE wildcards in search", async () => {
    const { body } = await call<unknown[]>("/api/items?q=%25%25");
    expect(body).toEqual([]);
  });

  it("validates and round-trips watchlist rules", async () => {
    expect((await call("/api/watchlist", { method: "PUT", body: JSON.stringify({ item_id: 2447, rule: "below", price: 0 }) })).status).toBe(400);
    expect((await call("/api/watchlist", { method: "PUT", body: "nope" })).status).toBe(400);
    expect((await call("/api/watchlist", { method: "PUT", body: JSON.stringify({ item_id: 2447, rule: "below", price: 15 }) })).status).toBe(200);
    const { body } = await call<WatchRow[]>("/api/watchlist");
    expect(body).toEqual([expect.objectContaining({ item_id: 2447, rule: "below", price: 15, name: "Peacebloom", current: expect.objectContaining({ p10: 20 }) })]);
    await call("/api/watchlist/2447/below", { method: "DELETE" });
    expect((await call<WatchRow[]>("/api/watchlist")).body).toEqual([]);
  });

  it("returns JSON 404 for unknown API routes", async () => {
    expect((await call("/api/nope")).status).toBe(404);
  });
});

describe("CSRF guard", () => {
  it("refuses writes from another origin and allows same-origin and Origin-less clients", async () => {
    const body = JSON.stringify({ item_id: 2447, rule: "track" });
    const put = (headers: Record<string, string>) => call("/api/watchlist", { method: "PUT", body, headers: { "Content-Type": "application/json", ...headers } });
    expect((await put({ Origin: "https://evil.example" })).status).toBe(403);
    expect((await put({ "Sec-Fetch-Site": "cross-site" })).status).toBe(403);
    expect((await put({ Origin: "http://localhost" })).status).toBe(200);
    expect((await put({})).status).toBe(200);
    // Reads are unaffected.
    expect((await call("/api/watchlist", { headers: { Origin: "https://evil.example" } })).status).toBe(200);
  });
});

