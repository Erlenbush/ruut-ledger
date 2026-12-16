// Phase 0 step 3: list auction houses, then time a full fetch + parse of each
// house matching AUCTION_HOUSE_MATCH (default "alliance"), measuring memory for
// both JSON.parse and the streaming parser the Worker uses.
// Node numbers are a proxy; the real Worker CPU time comes from the first
// deployed run's observability logs (see docs/phase0-findings.md).
import JSONParser from "@streamparser/json/jsonparser.js";
import { clientToken, get, row, saveFixture, API, ns } from "./lib.mjs";

const ruleset = process.env.RULESET_ID ?? "1";
const match = new RegExp(process.env.AUCTION_HOUSE_MATCH ?? "alliance", "i");
const token = await clientToken();

const index = await get(token, `/data/wow/ruleset/${ruleset}/auctions/`, "dynamic");
row("auction index", index);
await saveFixture("auctions-index", index);
const houses = index.body?.auctions ?? [];
console.log(`\n${houses.length} houses:`);
for (const h of houses) console.log(`  ${match.test(h.name) ? "*" : " "} ${h.id}\t${h.name}`);
const picked = houses.filter((h) => match.test(h.name));
if (picked.length === 0) {
  console.log(`\nNo house matched /${match.source}/i. Inspect fixtures/auctions-index.json and rerun with AUCTION_HOUSE_MATCH=...`);
  process.exit(1);
}

const mb = (n) => `${(n / 1048576).toFixed(1)}MB`;
for (const h of picked) {
  for (const suffix of ["", "/commodities"]) {
    const path = `/data/wow/ruleset/${ruleset}/auctions/${h.id}${suffix}`;
    const u = new URL(API + path);
    u.searchParams.set("namespace", ns("dynamic"));
    const t0 = performance.now();
    const res = await fetch(u, { headers: { Authorization: `Bearer ${token}` } });
    if (!res.ok) { console.log(`${res.status} ${h.name}${suffix}`); continue; }
    const buf = new Uint8Array(await res.arrayBuffer());
    const tFetch = performance.now() - t0;

    global.gc?.();
    const heap0 = process.memoryUsage().heapUsed;
    const t1 = performance.now();
    let n = 0;
    const p = new JSONParser({ paths: ["$.auctions.*"], keepStack: false });
    const sample = [];
    p.onValue = ({ value }) => { if (n++ < 50) sample.push(value); };
    p.write(buf);
    if (!p.isEnded) p.end(); // auto-ends when the top-level object closes
    const tStream = performance.now() - t1;
    const heapStream = process.memoryUsage().heapUsed - heap0;

    const t2 = performance.now();
    const full = JSON.parse(new TextDecoder().decode(buf));
    const tParse = performance.now() - t2;
    const heapFull = process.memoryUsage().heapUsed - heap0;

    console.log(`${h.name}${suffix}: ${n} listings, ${mb(buf.length)}; fetch ${tFetch.toFixed(0)}ms, ` +
      `stream-parse ${tStream.toFixed(0)}ms (heap +${mb(heapStream)}), JSON.parse ${tParse.toFixed(0)}ms (heap +${mb(heapFull)})`);
    await saveFixture(`auctions-${h.id}${suffix.replace("/", "-")}-sample`, {
      status: res.status, topLevelKeys: Object.keys(full), listingCount: n, sample,
    });
  }
}
console.log("\nRun with `node --expose-gc` for steadier heap numbers.");
