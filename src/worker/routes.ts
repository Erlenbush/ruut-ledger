import { Hono } from "hono";
import { z } from "zod";
import type {
  CharacterDetail,
  CharacterListItem,
  GearSlot,
  HouseInfo,
  InventoryResponse,
  InventoryRow,
  ItemDetail,
  Point,
  PriceRow,
  AlertRow,
  ProfitResponse,
  ProfRow,
  PushStatus,
  RepRow,
  WatchRow,
} from "../shared/api";
import { computeProfit, sortProfits, type PriceInfo } from "../shared/profit";
import type { AccessIdentity } from "./access";
import { nowSec } from "./db";
import { pushAll, vapidConfigured } from "./push";

type App = { Bindings: Env; Variables: { identity: AccessIdentity } };
export const api = new Hono<App>();

const DAY = 86400;
const ITEM_COLS = "i.name, i.quality, i.icon, i.item_level, i.slot AS inventory_type, COALESCE(i.api_status, 'pending') AS api_status";

/** Group [key, ts, v] rows into series, carrying the last pre-window value to the window start. */
function seriesBy<K>(rows: { k: K; ts: number; v: number }[], since: number): Map<K, Point[]> {
  const out = new Map<K, Point[]>();
  for (const r of rows) {
    let s = out.get(r.k);
    if (!s) out.set(r.k, (s = []));
    if (r.ts < since) {
      // rows are ts-ascending: keep only the latest pre-window point, pinned to `since`
      s.length = 0;
      s.push({ ts: since, v: r.v });
    } else s.push({ ts: r.ts, v: r.v });
  }
  return out;
}

api.get("/characters", async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT c.id, c.slug, c.name, c.surname, c.class, c.race, c.faction, c.updated_at,
            (SELECT level FROM char_snapshots s WHERE s.character_id = c.id ORDER BY ts DESC LIMIT 1) AS level
     FROM characters c ORDER BY c.name`,
  ).all<CharacterListItem>();
  return c.json(results);
});

api.get("/characters/:slug", async (c) => {
  const db = c.env.DB;
  const character = await db
    .prepare(
      `SELECT c.id, c.slug, c.name, c.surname, c.class, c.race, c.faction, c.updated_at,
              (SELECT level FROM char_snapshots s WHERE s.character_id = c.id ORDER BY ts DESC LIMIT 1) AS level
       FROM characters c WHERE c.slug = ?`,
    )
    .bind(c.req.param("slug"))
    .first<CharacterListItem>();
  if (!character) return c.json({ error: "character not found (not polled yet?)" }, 404);
  const id = character.id;
  const since = nowSec() - 30 * DAY;

  const [snaps, gear, gearChanges, reps, repHist, profs, profHist, recipes, quests, questCount, gold, goldHist, hashes] = await db.batch([
    db.prepare("SELECT ts, level, experience FROM char_snapshots WHERE character_id = ? ORDER BY ts").bind(id),
    db.prepare(`SELECT e.slot, e.item_id, e.enchant, e.valid_from, ${ITEM_COLS} FROM equipment e LEFT JOIN items i USING (item_id)
                WHERE e.character_id = ? AND e.valid_to IS NULL`).bind(id),
    db.prepare(`SELECT e.slot, e.item_id, e.enchant, e.valid_from, e.valid_to, ${ITEM_COLS} FROM equipment e LEFT JOIN items i USING (item_id)
                WHERE e.character_id = ? AND e.valid_from > (SELECT MIN(valid_from) FROM equipment WHERE character_id = ?1)
                ORDER BY e.valid_from DESC LIMIT 20`).bind(id),
    db.prepare(`SELECT r.* FROM reputation_history r
                JOIN (SELECT faction_id, MAX(ts) AS ts FROM reputation_history WHERE character_id = ?1 GROUP BY faction_id) l
                  ON l.faction_id = r.faction_id AND l.ts = r.ts
                WHERE r.character_id = ?1 ORDER BY r.raw DESC`).bind(id),
    db.prepare("SELECT faction_id AS k, ts, raw AS v FROM reputation_history WHERE character_id = ? ORDER BY ts").bind(id),
    db.prepare(`SELECT p.* FROM profession_history p
                JOIN (SELECT profession_id, MAX(ts) AS ts FROM profession_history WHERE character_id = ?1 GROUP BY profession_id) l
                  ON l.profession_id = p.profession_id AND l.ts = p.ts
                WHERE p.character_id = ?1 ORDER BY p.kind, p.skill DESC`).bind(id),
    db.prepare("SELECT profession_id AS k, ts, skill AS v FROM profession_history WHERE character_id = ? ORDER BY ts").bind(id),
    db.prepare("SELECT profession_id, COUNT(*) AS n FROM character_recipes WHERE character_id = ? GROUP BY profession_id").bind(id),
    db.prepare(`SELECT qc.quest_id, q.name, qc.first_seen_ts FROM quest_completions qc LEFT JOIN quests q USING (quest_id)
                WHERE qc.character_id = ? AND qc.first_seen_ts > 0 ORDER BY qc.first_seen_ts DESC LIMIT 25`).bind(id),
    db.prepare("SELECT COUNT(*) AS n FROM quest_completions WHERE character_id = ?").bind(id),
    db.prepare("SELECT copper, ts FROM gold_history WHERE character_id = ? ORDER BY ts DESC LIMIT 1").bind(id),
    db.prepare("SELECT 0 AS k, ts, copper AS v FROM gold_history WHERE character_id = ? ORDER BY ts").bind(id),
    db.prepare("SELECT MAX(ts) AS changed FROM payload_hashes WHERE character_id = ?").bind(id),
  ]);

  const repSeries = seriesBy(repHist!.results as { k: number; ts: number; v: number }[], since);
  const profSeries = seriesBy(profHist!.results as { k: number; ts: number; v: number }[], since);
  const recipeCounts = new Map((recipes!.results as { profession_id: number; n: number }[]).map((r) => [r.profession_id, r.n]));
  const snapRows = snaps!.results as { ts: number; level: number | null; experience: number | null }[];
  const lastPolled = await db
    .prepare("SELECT last_ok FROM endpoint_status WHERE endpoint = ?")
    .bind(`profile:${character.slug}`)
    .first<number>("last_ok");

  const body: CharacterDetail = {
    character,
    experience: snapRows.at(-1)?.experience ?? null,
    levelSeries: snapRows.filter((s) => s.level != null).map((s) => ({ ts: s.ts, v: s.level! })),
    gear: gear!.results as GearSlot[],
    gearChanges: gearChanges!.results as CharacterDetail["gearChanges"],
    reputations: (reps!.results as Omit<RepRow, "series">[]).map((r) => ({ ...r, series: repSeries.get(r.faction_id) ?? [] })),
    professions: (profs!.results as Omit<ProfRow, "series" | "recipes">[]).map((p) => ({
      ...p,
      series: profSeries.get(p.profession_id) ?? [],
      recipes: recipeCounts.get(p.profession_id) ?? 0,
    })),
    recentQuests: quests!.results as CharacterDetail["recentQuests"],
    questCount: (questCount!.results[0] as { n: number }).n,
    gold: (gold!.results[0] as CharacterDetail["gold"]) ?? null,
    goldSeries: seriesBy(goldHist!.results as { k: number; ts: number; v: number }[], since).get(0) ?? [],
    lastPolled: lastPolled ?? null,
    lastChanged: (hashes!.results[0] as { changed: number | null }).changed,
  };
  return c.json(body);
});

api.get("/houses", async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT h.house_id, h.name, h.faction,
            (SELECT MAX(hour) FROM price_hourly p WHERE p.house_id = h.house_id) AS latest_hour,
            (SELECT COUNT(*) FROM price_hourly p WHERE p.house_id = h.house_id
               AND p.hour = (SELECT MAX(hour) FROM price_hourly WHERE house_id = h.house_id)) AS items_priced,
            (SELECT COALESCE(SUM(quantity), 0) FROM price_hourly p WHERE p.house_id = h.house_id
               AND p.hour = (SELECT MAX(hour) FROM price_hourly WHERE house_id = h.house_id)) AS units
     FROM auction_houses h WHERE h.faction IS NOT NULL ORDER BY h.house_id`,
  ).all<HouseInfo>();
  return c.json(results);
});

/** Default house for prices: first pinned id, else the house with the most units priced. */
async function defaultHouse(env: Env): Promise<number | null> {
  const pinned = (env.AUCTION_HOUSE_IDS ?? "").split(",").map((s) => Number(s.trim())).find(Boolean);
  if (pinned) return pinned;
  const row = await env.DB.prepare(
    `SELECT house_id FROM price_hourly WHERE hour = (SELECT MAX(hour) FROM price_hourly)
     GROUP BY house_id ORDER BY SUM(quantity) DESC LIMIT 1`,
  ).first<number>("house_id");
  return row ?? null;
}

const houseParam = (v: string | undefined) => (v && /^\d+$/.test(v) ? Number(v) : null);

api.get("/characters/:slug/inventory", async (c) => {
  const db = c.env.DB;
  const id = await db.prepare("SELECT id FROM characters WHERE slug = ?").bind(c.req.param("slug")).first<number>("id");
  if (id == null) return c.json({ error: "character not found" }, 404);
  const house = houseParam(c.req.query("house")) ?? (await defaultHouse(c.env));
  const hour = house ? await db.prepare("SELECT MAX(hour) AS h FROM price_hourly WHERE house_id = ?").bind(house).first<number>("h") : null;
  const cutBps = Number(c.env.AH_CUT_BPS);
  const [rows, snaps] = await db.batch([
    db.prepare(
      `SELECT l.container, l.item_id, l.count, ${ITEM_COLS}, i.sell_price, p.p10
       FROM inventory_latest l LEFT JOIN items i USING (item_id)
       LEFT JOIN price_hourly p ON p.item_id = l.item_id AND p.house_id = ?2 AND p.hour = ?3
       WHERE l.character_id = ?1`,
    ).bind(id, house, hour),
    db.prepare("SELECT container, MAX(ts) AS ts FROM inventory_snapshots WHERE character_id = ? GROUP BY container").bind(id),
  ]);
  const totals = { bags: 0, bank: 0, unpriced: 0 };
  const out: InventoryRow[] = (rows!.results as (InventoryRow & { sell_price: number | null; p10: number | null })[]).map(
    ({ sell_price, p10, ...r }) => {
      const ah = p10 != null ? Math.floor((p10 * (10_000 - cutBps)) / 10_000) : null;
      const vendor = sell_price && sell_price > 0 ? sell_price : null;
      const unit = ah != null && (vendor == null || ah >= vendor) ? ah : vendor;
      const row: InventoryRow = { ...r, unit_value: unit, value_source: unit == null ? null : unit === ah ? "ah" : "vendor" };
      if (unit == null) totals.unpriced++;
      else totals[r.container] += unit * r.count;
      return row;
    },
  );
  out.sort((a, b) => (b.unit_value ?? 0) * b.count - (a.unit_value ?? 0) * a.count || (a.name ?? "").localeCompare(b.name ?? ""));
  const snapTs = new Map((snaps!.results as { container: string; ts: number }[]).map((r) => [r.container, r.ts]));
  const body: InventoryResponse = {
    house,
    hour,
    ahCutBps: cutBps,
    snapshots: { bags: snapTs.get("bags") ?? null, bank: snapTs.get("bank") ?? null },
    rows: out,
    totals,
  };
  return c.json(body);
});

api.get("/items", async (c) => {
  const q = (c.req.query("q") ?? "").trim();
  if (q.length < 2) return c.json([]);
  const { results } = await c.env.DB.prepare(
    `SELECT i.item_id, ${ITEM_COLS} FROM items i WHERE i.name LIKE ? ESCAPE '\\' ORDER BY LENGTH(i.name), i.name LIMIT 20`,
  )
    .bind(`%${q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`)
    .all();
  return c.json(results);
});

api.get("/items/:id{[0-9]+}", async (c) => {
  const id = Number(c.req.param("id"));
  const days = Math.min(Number(c.req.query("days") ?? 7) || 7, 90);
  const house = houseParam(c.req.query("house"));
  const meta = await c.env.DB.prepare(`SELECT ? AS item_id, ${ITEM_COLS} FROM (SELECT 1) LEFT JOIN items i ON i.item_id = ?`)
    .bind(id, id)
    .first<ItemDetail>();
  const [latest, history] = await c.env.DB.batch([
    c.env.DB.prepare(
      `SELECT p.house_id, p.hour, p.min_buyout, p.p10, p.median, p.quantity FROM price_hourly p
       JOIN (SELECT house_id, MAX(hour) AS hour FROM price_hourly WHERE item_id = ?1 GROUP BY house_id) l
         ON l.house_id = p.house_id AND l.hour = p.hour
       WHERE p.item_id = ?1 ORDER BY p.house_id`,
    ).bind(id),
    c.env.DB.prepare(
      `SELECT house_id, hour, min_buyout, p10, median, quantity FROM price_hourly
       WHERE item_id = ? AND hour >= ? AND (? IS NULL OR house_id = ?) ORDER BY hour`,
    ).bind(id, nowSec() - days * DAY, house, house),
  ]);
  return c.json({ ...meta!, latest: latest!.results as PriceRow[], history: history!.results as PriceRow[] } satisfies ItemDetail);
});

api.get("/profit", async (c) => {
  const db = c.env.DB;
  const house = houseParam(c.req.query("house")) ?? (await defaultHouse(c.env));
  const ahCutBps = Number(c.env.AH_CUT_BPS ?? 500);
  const hour = house ? await db.prepare("SELECT MAX(hour) AS h FROM price_hourly WHERE house_id = ?").bind(house).first<number>("h") : null;

  const [recipes, reagents, prices, items, profs] = await db.batch([
    db.prepare(
      `SELECT DISTINCT r.recipe_id, r.name, r.crafted_item_id, r.crafted_qty, cr.profession_id FROM recipes r
       JOIN character_recipes cr USING (recipe_id) WHERE r.status = 'ok' AND r.crafted_item_id IS NOT NULL`,
    ),
    db.prepare(`SELECT recipe_id, item_id, quantity FROM recipe_reagents WHERE recipe_id IN (SELECT recipe_id FROM character_recipes)`),
    db.prepare("SELECT item_id, p10, min_buyout, quantity FROM price_hourly WHERE house_id = ? AND hour = ?").bind(house, hour),
    db.prepare(
      `SELECT item_id, name, quality, purchase_price FROM items WHERE item_id IN (
         SELECT item_id FROM recipe_reagents UNION SELECT crafted_item_id FROM recipes)`,
    ),
    db.prepare("SELECT DISTINCT profession_id, name FROM profession_history"),
  ]);

  const priceMap = new Map<number, PriceInfo>(
    (prices!.results as { item_id: number; p10: number | null; min_buyout: number | null; quantity: number }[]).map((p) => [
      p.item_id,
      { p10: p.p10, minBuyout: p.min_buyout, quantity: p.quantity },
    ]),
  );
  const itemRows = items!.results as { item_id: number; name: string | null; quality: string | null; purchase_price: number | null }[];
  const vendor = new Map(itemRows.map((i) => [i.item_id, i.purchase_price]));
  const itemInfo = new Map(itemRows.map((i) => [i.item_id, i]));
  const profNames = new Map((profs!.results as { profession_id: number; name: string }[]).map((p) => [p.profession_id, p.name]));
  const reagentsBy = new Map<number, { itemId: number; quantity: number }[]>();
  for (const r of reagents!.results as { recipe_id: number; item_id: number; quantity: number }[]) {
    let l = reagentsBy.get(r.recipe_id);
    if (!l) reagentsBy.set(r.recipe_id, (l = []));
    l.push({ itemId: r.item_id, quantity: r.quantity });
  }

  const rows = sortProfits(
    (recipes!.results as { recipe_id: number; name: string; crafted_item_id: number; crafted_qty: number | null; profession_id: number }[]).map((r) => ({
      ...computeProfit(
        { recipeId: r.recipe_id, name: r.name, craftedItemId: r.crafted_item_id, craftedQty: r.crafted_qty, reagents: reagentsBy.get(r.recipe_id) ?? [] },
        priceMap,
        vendor,
        ahCutBps,
      ),
      profession_id: r.profession_id,
    })),
  ).map((r) => ({
    ...r,
    craftedName: itemInfo.get(r.craftedItemId!)?.name ?? null,
    craftedQuality: itemInfo.get(r.craftedItemId!)?.quality ?? null,
    profession: profNames.get(r.profession_id) ?? null,
  }));
  const names = Object.fromEntries(itemRows.filter((i) => i.name).map((i) => [i.item_id, i.name!]));
  return c.json({ house, hour: hour ?? null, ahCutBps, rows, names } satisfies ProfitResponse);
});

// ------------------------------------------------------------------ watchlist

api.get("/watchlist", async (c) => {
  const house = houseParam(c.req.query("house")) ?? (await defaultHouse(c.env));
  const { results } = await c.env.DB.prepare(
    `SELECT w.item_id, w.rule, w.price, w.created_at, w.last_alert_ts, ${ITEM_COLS},
            p.house_id, p.hour, p.min_buyout, p.p10, p.median, p.quantity
     FROM watchlist w LEFT JOIN items i USING (item_id)
     LEFT JOIN price_hourly p ON p.item_id = w.item_id AND p.house_id = ?1
       AND p.hour = (SELECT MAX(hour) FROM price_hourly WHERE house_id = ?1 AND item_id = w.item_id)
     ORDER BY i.name`,
  )
    .bind(house)
    .all<Record<string, unknown>>();
  const rows: WatchRow[] = results.map((r) => ({
    item_id: r.item_id as number,
    name: r.name as string | null,
    quality: r.quality as string | null,
    icon: r.icon as string | null,
    item_level: r.item_level as number | null,
    inventory_type: r.inventory_type as string | null,
    api_status: r.api_status as string,
    rule: r.rule as WatchRow["rule"],
    price: r.price as number,
    created_at: r.created_at as number,
    last_alert_ts: r.last_alert_ts as number | null,
    current: r.hour == null ? null : ({ house_id: r.house_id, hour: r.hour, min_buyout: r.min_buyout, p10: r.p10, median: r.median, quantity: r.quantity } as PriceRow),
  }));
  return c.json(rows);
});

const WatchBody = z.object({
  item_id: z.number().int().positive(),
  rule: z.enum(["below", "above", "track"]),
  price: z.number().int().min(0).max(1e12).default(0),
});

api.put("/watchlist", async (c) => {
  const parsed = WatchBody.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: z.prettifyError(parsed.error) }, 400);
  const { item_id, rule, price } = parsed.data;
  if (rule !== "track" && price <= 0) return c.json({ error: "price must be > 0 for below/above rules" }, 400);
  await c.env.DB.batch([
    c.env.DB.prepare(
      `INSERT INTO watchlist (item_id, rule, price, created_at) VALUES (?1, ?2, ?3, ?4)
       ON CONFLICT(item_id, rule) DO UPDATE SET price = ?3, last_alert_ts = NULL`,
    ).bind(item_id, rule, price, nowSec()),
    // Make sure the item exists for name lookups and metadata refresh.
    c.env.DB.prepare("INSERT OR IGNORE INTO items (item_id, source, api_status, fetched_at) VALUES (?, 'pending', 'pending', 0)").bind(item_id),
  ]);
  return c.json({ ok: true });
});

api.delete("/watchlist/:id{[0-9]+}/:rule{below|above|track}", async (c) => {
  await c.env.DB.prepare("DELETE FROM watchlist WHERE item_id = ? AND rule = ?").bind(Number(c.req.param("id")), c.req.param("rule")).run();
  return c.json({ ok: true });
});

api.get("/status", async (c) => {
  const { results } = await c.env.DB.prepare("SELECT * FROM endpoint_status ORDER BY endpoint").all();
  return c.json(results);
});

// --- Web Push ---------------------------------------------------------------

const b64url = z.string().regex(/^[A-Za-z0-9_-]+={0,2}$/);
const Subscription = z.object({
  endpoint: z.url({ protocol: /^https$/ }).max(1000),
  keys: z.object({ p256dh: b64url.max(200), auth: b64url.max(100) }),
});

api.get("/push", async (c) => {
  const devices = (await c.env.DB.prepare("SELECT COUNT(*) AS n FROM push_subscriptions").first<number>("n")) ?? 0;
  const body: PushStatus = { publicKey: vapidConfigured(c.env) ? c.env.VAPID_PUBLIC_KEY! : null, devices };
  return c.json(body);
});

api.put("/push/subscription", async (c) => {
  const parsed = Subscription.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: z.prettifyError(parsed.error) }, 400);
  const { endpoint, keys } = parsed.data;
  await c.env.DB.prepare(
    `INSERT INTO push_subscriptions (endpoint, keys, created_at) VALUES (?, ?, ?)
     ON CONFLICT(endpoint) DO UPDATE SET keys = excluded.keys`,
  )
    .bind(endpoint, JSON.stringify(keys), nowSec())
    .run();
  return c.json({ ok: true });
});

api.delete("/push/subscription", async (c) => {
  const endpoint = z.object({ endpoint: z.string().max(1000) }).safeParse(await c.req.json().catch(() => null));
  if (!endpoint.success) return c.json({ error: "endpoint required" }, 400);
  await c.env.DB.prepare("DELETE FROM push_subscriptions WHERE endpoint = ?").bind(endpoint.data.endpoint).run();
  return c.json({ ok: true });
});

api.post("/push/test", async (c) => {
  if (!vapidConfigured(c.env)) return c.json({ error: "VAPID keys are not configured on the server" }, 503);
  const sent = await pushAll(c.env, { title: "Ruut Ledger", body: "Test notification: alerts will arrive like this.", tag: "test", url: "/#/more" });
  return c.json({ sent });
});

api.get("/alerts", async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT a.item_id, i.name, a.rule, a.price, a.house_id, a.ts, a.sent
     FROM alert_log a LEFT JOIN items i USING (item_id) ORDER BY a.ts DESC LIMIT 50`,
  ).all<AlertRow>();
  return c.json(results);
});
