import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pollCharacters } from "../../src/worker/jobs/characters";
import { characterRoutes, createTestEnv, fakeApi, fixture } from "./harness";

let t: Awaited<ReturnType<typeof createTestEnv>>;
const q = <T = Record<string, unknown>>(sql: string, ...b: unknown[]) => t.env.DB.prepare(sql).bind(...b).all<T>().then((r) => r.results);
const count = async (table: string, where = "1") => (await q<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table} WHERE ${where}`))[0]!.n;

const T0 = 1_800_000_000;

beforeAll(async () => {
  t = await createTestEnv();
}, 60_000);
afterAll(() => t?.dispose());

describe("character poll against phase 0 fixtures", () => {
  it("first poll imports a baseline", async () => {
    const { api } = fakeApi(t.env, characterRoutes());
    await pollCharacters(t.env, api, T0);

    const [c] = await q("SELECT * FROM characters");
    expect(c).toMatchObject({ id: 9710797, slug: "ruut-kit", name: "Ruut", surname: "Kit", faction: "ALLIANCE", class: "Priest", race: "Gnome" });
    expect(await q("SELECT level, experience FROM char_snapshots")).toEqual([{ level: 51, experience: 140156 }]);
    expect(await count("equipment", "valid_to IS NULL")).toBe(18);
    expect(await count("reputation_history")).toBe(14);
    expect(await count("profession_history")).toBe(5);
    expect(await count("quest_completions")).toBe(686);
    expect(await count("quest_completions", "first_seen_ts = 0")).toBe(686); // baseline, not "completed now"
    expect(await count("character_recipes", "first_seen_ts = 0")).toBe(74);
    expect(await count("payload_hashes")).toBe(5);
  });

  it("refreshes recipe and item metadata after the poll", async () => {
    expect(await count("recipes", "status = 'ok'")).toBe(50); // bounded per hourly run
    expect(await count("recipe_reagents")).toBeGreaterThan(0);
    const [circlet] = await q("SELECT * FROM items WHERE item_id = 10041");
    // 10041 may or may not be in the first 50 item refreshes; it's seeded from equipment either way.
    expect(circlet).toMatchObject({ name: "Dreamweave Circlet", quality: "RARE" });
  });

  it("an unchanged second poll writes nothing new", async () => {
    const before = await Promise.all(["char_snapshots", "equipment", "reputation_history", "profession_history", "quest_completions"].map((x) => count(x)));
    const { api } = fakeApi(t.env, characterRoutes());
    await pollCharacters(t.env, api, T0 + 3600);
    const after = await Promise.all(["char_snapshots", "equipment", "reputation_history", "profession_history", "quest_completions"].map((x) => count(x)));
    expect(after).toEqual(before);
  });

  it("records changes as history", async () => {
    const routes = characterRoutes();
    const eq = fixture("character-equipment").body;
    eq.equipped_items[0].item.id = 99999; // new helmet
    eq.equipped_items[0].name = "Test Helm";
    routes.set("/profile/wow/character/ruut-kit/equipment", () => eq);
    const reps = fixture("character-reputations").body;
    reps.reputations[0].standing.raw += 100;
    routes.set("/profile/wow/character/ruut-kit/reputations", () => reps);
    const quests = fixture("character-quests-completed").body;
    quests.quests.push({ id: 424242, name: "A New Quest" });
    routes.set("/profile/wow/character/ruut-kit/quests/completed", () => quests);
    const sum = fixture("character-summary").body;
    sum.level = 52;
    routes.set("/profile/wow/character/ruut-kit", () => sum);

    const { api } = fakeApi(t.env, routes);
    const T2 = T0 + 7200;
    await pollCharacters(t.env, api, T2);

    expect(await q("SELECT item_id, valid_to FROM equipment WHERE slot = 'HEAD' ORDER BY valid_from")).toEqual([
      { item_id: 10041, valid_to: T2 },
      { item_id: 99999, valid_to: null },
    ]);
    expect(await count("equipment", "valid_to IS NULL")).toBe(18);
    expect(await count("reputation_history")).toBe(15);
    expect(await q("SELECT first_seen_ts FROM quest_completions WHERE quest_id = 424242")).toEqual([{ first_seen_ts: T2 }]);
    expect(await q("SELECT name FROM quests WHERE quest_id = 424242")).toEqual([{ name: "A New Quest" }]);
    expect((await q("SELECT level FROM char_snapshots ORDER BY ts")).map((r) => r.level)).toEqual([51, 52]);
    expect(await q("SELECT name, source FROM items WHERE item_id = 99999")).toEqual([{ name: "Test Helm", source: "profile" }]);
  });

  it("marks 404 items missing and keeps the seeded name", async () => {
    const { api } = fakeApi(t.env, characterRoutes());
    const { refreshItems } = await import("../../src/worker/jobs/metadata");
    await refreshItems(t.env, api, T0 + 9000, 5000);
    expect(await q("SELECT name, api_status FROM items WHERE item_id = 279833")).toEqual([{ name: "Courier's Clasp", api_status: "missing" }]);
    expect(await q("SELECT item_level, icon, source FROM items WHERE item_id = 10041")).toEqual([
      { item_level: 50, icon: "https://render.worldofwarcraft.com/forever-us/icons/56/132767.jpg", source: "blizzard" },
    ]);
    expect(await count("items", "api_status = 'pending'")).toBe(0);
  });

  it("degrades per endpoint when one 404s", async () => {
    const routes = characterRoutes();
    routes.delete("/profile/wow/character/ruut-kit/reputations");
    const { api } = fakeApi(t.env, routes);
    await pollCharacters(t.env, api, T0 + 10800);
    const [s] = await q<{ last_status: number }>("SELECT last_status FROM endpoint_status WHERE endpoint = 'profile:ruut-kit:reputations'");
    expect(s!.last_status).toBe(404);
    const [ok] = await q<{ last_ok: number }>("SELECT last_ok FROM endpoint_status WHERE endpoint = 'profile:ruut-kit:equipment'");
    expect(ok!.last_ok).toBeGreaterThan(0);
  });
});
