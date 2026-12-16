// Phase 0 step 4: what share of Ruut's equipped items (plus any extra IDs you
// pass, e.g. bag contents) and sampled AH items 404 on /data/wow/item/{id}?
// Usage: node --env-file=spike/.env spike/04-item-coverage.mjs [extraId ...]
import { readFile } from "node:fs/promises";
import { clientToken, get, saveFixture } from "./lib.mjs";

const fx = (name) => readFile(new URL(`./fixtures/${name}.json`, import.meta.url), "utf8").then(JSON.parse).catch(() => null);

const ids = { equipped: new Set(), extra: new Set(process.argv.slice(2).map(Number).filter(Boolean)), auction: new Set() };
const equip = await fx("character-equipment");
for (const it of equip?.body?.equipped_items ?? []) if (it?.item?.id) ids.equipped.add(it.item.id);
const { readdir } = await import("node:fs/promises");
for (const f of await readdir(new URL("./fixtures/", import.meta.url))) {
  if (!f.startsWith("auctions-") || !f.endsWith("-sample.json")) continue;
  const s = await fx(f.slice(0, -5));
  for (const a of s?.sample ?? []) if (a?.item?.id) ids.auction.add(a.item.id);
}

const token = await clientToken();
const report = {};
for (const [group, set] of Object.entries(ids)) {
  const missing = [];
  for (const id of set) {
    const r = await get(token, `/data/wow/item/${id}`, "static");
    if (r.status === 404) missing.push(id);
    else if (r.status !== 200) console.warn(`item ${id}: HTTP ${r.status}`);
    await new Promise((res) => setTimeout(res, 25)); // stay far under 100 req/s
  }
  report[group] = { checked: set.size, missing: missing.length, pct: set.size ? +(100 * missing.length / set.size).toFixed(1) : null, missingIds: missing };
  console.log(`${group.padEnd(9)} ${missing.length}/${set.size} missing (${report[group].pct ?? "n/a"}%)`);
}
await saveFixture("item-coverage", report);
