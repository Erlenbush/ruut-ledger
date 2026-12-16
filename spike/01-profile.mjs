// Phase 0 step 1: client-credentials token → character profile + sub-endpoints.
// Saves every response (including 404s) to spike/fixtures/.
import { clientToken, get, row, saveFixture } from "./lib.mjs";

const slug = process.env.CHARACTER_SLUG ?? "ruut-kit";
const ruleset = process.env.RULESET_ID ?? "1";
const token = await clientToken();

const subs = ["", "/equipment", "/quests", "/quests/completed", "/reputations", "/professions", "/statistics",
  "/achievements", "/collections", "/titles", "/specializations", "/character-media", "/appearance"];

console.log(`status    time      size  endpoint`);
for (const s of subs) {
  const r = await get(token, `/profile/wow/character/${slug}${s}`, "profile");
  row(`character${s || " (summary)"}`, r);
  await saveFixture(`character${s.replaceAll("/", "-") || "-summary"}`, r);
}

for (const [label, path] of [["ruleset-index", "/data/wow/ruleset/index"], [`ruleset-${ruleset}`, `/data/wow/ruleset/${ruleset}`]]) {
  const r = await get(token, path, "dynamic");
  row(label, r);
  await saveFixture(label, r);
}

console.log("\nIf the summary is 404: check the Battle.net privacy toggle, level >= 10, and that Ruut has logged out once.");
