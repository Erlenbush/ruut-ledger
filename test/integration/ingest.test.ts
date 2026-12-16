import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { InventoryResponse } from "../../src/shared/api";
import worker from "../../src/worker/index";
import { ingest, MAX_BODY } from "../../src/worker/ingest";
import { pollCharacters } from "../../src/worker/jobs/characters";
import { characterRoutes, createTestEnv, fakeApi } from "./harness";

const ROOT = new URL("../../", import.meta.url).pathname;
/** Written by the Python uploader from the Lua harness's SavedVariables: the cross-language contract. */
const CONTRACT = readFileSync(join(ROOT, "uploader/tests/fixtures/ingest-payload.json"));
// The uploader sends compact, key-sorted JSON; the fixture file is pretty-printed for review.
const contractBytes = () => new TextEncoder().encode(JSON.stringify(sortKeys(JSON.parse(CONTRACT.toString("utf8")))));
const CONTRACT_NOW = 1_800_000_200;

function sortKeys(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(sortKeys);
  if (v && typeof v === "object")
    return Object.fromEntries(Object.keys(v).sort().map((k) => [k, sortKeys((v as Record<string, unknown>)[k])]));
  return v;
}

let t: Awaited<ReturnType<typeof createTestEnv>>;
let env: Env;
const now = Math.floor(Date.now() / 1000);

async function freshEnv() {
  t?.dispose();
  t = await createTestEnv();
  env = { ...t.env, DEV_BYPASS_ACCESS: "1" };
  const { api } = fakeApi(env, characterRoutes());
  await pollCharacters(env, api, now - 3600);
}

async function call<T = unknown>(path: string, init?: RequestInit): Promise<{ status: number; body: T }> {
  const res = await worker.fetch!(new Request(`http://localhost${path}`, init) as any, env, {} as ExecutionContext);
  const text = await res.text();
  return { status: res.status, body: (text.startsWith("{") || text.startsWith("[") ? JSON.parse(text) : text) as T };
}

const post = (body: BodyInit, headers: Record<string, string> = { "Content-Type": "application/json" }) =>
  call<any>("/api/ingest", { method: "POST", body, headers });

const db = () => env.DB;

afterAll(() => t?.dispose());

describe("ingest contract (uploader fixture)", () => {
  // Fixture timestamps are in 2027: give this block its own database.
  beforeAll(freshEnv, 120_000);

  it("maps the addon character by name, binds its GUID and writes gold and inventory", async () => {
    const res = await ingest(env, contractBytes(), CONTRACT_NOW);
    expect(res.duplicate).toBe(false);
    expect(res.unmatched).toEqual([]);
    expect(res.characters).toEqual([
      { guid: "Player-4372-0ABCDEF0", name: "Ruut", slug: "ruut-kit", gold: 1, inventory: { bags: 2, bank: 1 }, dropped: 0 },
    ]);
    const guid = await db().prepare("SELECT addon_guid FROM characters WHERE slug = 'ruut-kit'").first("addon_guid");
    expect(guid).toBe("Player-4372-0ABCDEF0");

    // Three log entries in the same second collapse to the last value (also the current money).
    const gold = await db().prepare("SELECT copper, ts, source FROM gold_history").all();
    expect(gold.results).toEqual([{ copper: 100600, ts: 1800000120, source: "addon" }]);

    const inv = await db().prepare("SELECT container, item_id, count FROM inventory_latest ORDER BY container, item_id").all();
    expect(inv.results).toEqual([
      { container: "bags", item_id: 2447, count: 8 },
      { container: "bags", item_id: 10041, count: 1 },
      { container: "bank", item_id: 2447, count: 20 },
    ]);
  });

  it("answers a byte-identical resend as a duplicate without writing", async () => {
    const before = await db().prepare("SELECT COUNT(*) AS n FROM ingest_log").first("n");
    const res = await ingest(env, contractBytes(), CONTRACT_NOW + 60);
    expect(res.duplicate).toBe(true);
    expect(await db().prepare("SELECT COUNT(*) AS n FROM ingest_log").first("n")).toBe(before);
  });
});

/** A payload near the real clock, so the HTTP route's own `now` accepts it. */
function payload(over: Record<string, unknown> = {}, ts = now - 60) {
  return {
    schema: 1,
    addonSchema: 1,
    uploader: "0.1.0",
    characters: [
      {
        guid: "Player-4372-0ABCDEF0",
        name: "Ruut",
        level: 52,
        class: "PRIEST",
        faction: "Alliance",
        money: 250_000,
        moneyTs: ts,
        moneyLog: [
          [ts - 120, 240_000],
          [ts, 250_000],
        ],
        bags: [],
        bagsTs: ts,
        bank: null,
        bankTs: null,
        ...over,
      },
    ],
  };
}

describe("POST /api/ingest", () => {
  beforeAll(freshEnv, 120_000);
  it("accepts a valid upload, then reports the resend as a duplicate", async () => {
    const body = JSON.stringify(payload());
    const first = await post(body);
    expect(first.status).toBe(200);
    expect(first.body.duplicate).toBe(false);
    expect(first.body.characters[0]).toMatchObject({ slug: "ruut-kit", gold: 2, inventory: { bags: 0, bank: null } });
    const again = await post(body);
    expect(again.body.duplicate).toBe(true);
  });

  it("records an emptied bag as an empty snapshot, not stale contents", async () => {
    const full = payload({ bags: [[2447, 8]], bank: [[2447, 20]], bankTs: now - 600 }, now - 50);
    expect((await post(JSON.stringify(full))).body.characters[0].inventory).toEqual({ bags: 1, bank: 1 });
    // Bags emptied later; this upload has no bank scan (bank never opened since).
    await post(JSON.stringify(payload({ bags: [] }, now - 40)));
    const bags = await db().prepare("SELECT COUNT(*) AS n FROM inventory_latest WHERE container = 'bags'").first("n");
    expect(bags).toBe(0);
    const bank = await db().prepare("SELECT count FROM inventory_latest WHERE container = 'bank'").first("count");
    expect(bank).toBe(20); // bank: null leaves the last bank snapshot alone
  });

  it("drops entries with implausible timestamps and counts them", async () => {
    const res = await post(JSON.stringify(payload({ moneyLog: [[1_000, 5], [now + 10 * 86400, 6]] }, now - 30)));
    expect(res.status).toBe(200);
    expect(res.body.characters[0].dropped).toBe(2);
    const bad = await db().prepare("SELECT COUNT(*) AS n FROM gold_history WHERE copper IN (5, 6)").first("n");
    expect(bad).toBe(0);
  });

  it("reports an unknown character as unmatched and does not mark the upload accepted", async () => {
    const body = JSON.stringify(payload({ guid: "Player-4372-0000AAAA", name: "Nobody" }));
    const res = await post(body);
    expect(res.status).toBe(200);
    expect(res.body.unmatched).toEqual(["Nobody"]);
    const status = await db().prepare("SELECT status FROM ingest_log WHERE content_hash = ?").bind(res.body.hash).first("status");
    expect(status).toBe("partial");
    expect((await post(body)).body.duplicate).toBe(false); // retried, not swallowed as a duplicate
  });

  it("rejects malformed and wrongly typed bodies with 400 and logs them", async () => {
    expect((await post("{not json")).status).toBe(400);
    const res = await post(JSON.stringify(payload({ money: -1 })));
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/money/);
    const rejected = await db().prepare("SELECT COUNT(*) AS n FROM ingest_log WHERE status = 'rejected'").first("n");
    expect(rejected).toBe(2);
  });

  it("rejects a non-JSON content type with 415", async () => {
    expect((await post("x", { "Content-Type": "text/plain" })).status).toBe(415);
  });

  it("rejects bodies over the cap, declared or streamed", async () => {
    const big = "x".repeat(MAX_BODY + 1);
    expect((await post(big)).status).toBe(413);
    // No Content-Length: the streamed byte count still trips the cap.
    const stream = new ReadableStream({
      start(c) {
        for (let i = 0; i < 3; i++) c.enqueue(new TextEncoder().encode("y".repeat(400_000)));
        c.close();
      },
    });
    const res = await call<any>("/api/ingest", {
      method: "POST",
      body: stream,
      headers: { "Content-Type": "application/json" },
      // @ts-expect-error Node's fetch needs duplex for a streamed body
      duplex: "half",
    });
    expect(res.status).toBe(413);
  });
});

describe("GET /api/characters/:slug/inventory", () => {
  it("values items at the AH p10 after the cut, or vendor price, whichever is higher", async () => {
    // House 111: Peacebloom (2447) p10 20c, 19c after the 5% cut. Bank holds 20 from the test above.
    const hour = now - (now % 3600);
    await db().prepare("INSERT INTO price_hourly (house_id, item_id, hour, min_buyout, p10, median, quantity) VALUES (111, 2447, ?, 18, 20, 22, 50)").bind(hour).run();
    const res = await call<InventoryResponse>("/api/characters/ruut-kit/inventory?house=111");
    expect(res.status).toBe(200);
    expect(res.body.snapshots.bank).toBe(now - 600);
    const peacebloom = res.body.rows.find((r) => r.item_id === 2447)!;
    expect(peacebloom).toMatchObject({ container: "bank", count: 20, unit_value: 19, value_source: "ah" });
    expect(res.body.totals.bank).toBe(20 * 19);
    expect(res.body.totals.bags).toBe(0);
  });

  it("404s for an unknown character", async () => {
    expect((await call("/api/characters/nobody/inventory")).status).toBe(404);
  });
});
