# Phase 0 findings

Run date: **2026-12-16** · Region: **US** (confirmed) · Static namespace build seen in links: `static-1.60.1_70399-forever-us`
Fixtures: `spike/fixtures/` (all public data; no `*.private.json` yet because step 2 hasn't run).

## 1. Character profile (client credentials): works

Slug `ruut-kit` confirmed (`name` "Ruut", `surname` "Kit", id `9710797`, level 51 Gnome Priest, Alliance, ruleset 1 "PvP").

| Endpoint | Status | Notes |
|---|---|---|
| summary | 200 | Has `surname`, `ruleset`, `guild`, `last_login_timestamp` (ms). **No `average_item_level` / `equipped_item_level`**, no `realm`, no `active_spec`. |
| equipment | 200 | 18 slots. Each item embeds `name`, `quality`, `inventory_type`, `stats`, `armor`, `sell_price`, but **no `level`** (no item level). No enchantments on Ruut's gear today. |
| quests / quests/completed | 200 | 686 completed quest ids (100 KB). |
| reputations | 200 | 14 factions; `standing` = `{raw, value, max, tier, name}`. |
| professions | 200 | `primaries`/`secondaries` → `tiers[]` with `skill_points`, `max_skill_points` and **`known_recipes[]`** (Alchemy 300/300, 47 recipes; Herbalism 300; Cooking 108/150; Fishing 23/75; First Aid 225). |
| statistics, achievements, collections, titles, specializations, appearance | 200 | Not inspected in detail yet. |
| character-media | 200 | Assets `main-raw`, `main-sd-raw`, `avatar`, `avatar-sd`. No 404 lag observed (the profile has existed for a while). |
| ruleset index / ruleset 1 | 200 | Rulesets `1, 15, 3, 2`; ruleset 1 = "PvP", status UP, links to `/auctions/`. |

## 2. OAuth + gold: **not run yet**

Needs a browser sign-in that redirects to `localhost`, so it has to run on Stephen's PC:
`npm run spike:oauth` (with `http://localhost:8788/callback` registered on the client).

## 3. Auctions: works, bigger than the brief said

- 15 houses (ids 110–125, no 122). **All five Alliance houses are named "Alliance Auction House"** (110, 111, 112, 119, 123). Names can't tell them apart, and the house detail's `ruleset` field just echoes the request path. Which house Ruut actually uses is open (D-009).
- House 112 is empty: its response has no `auctions` key.
- Listing fields: items → `{id, item:{id, bonus_lists?}, buyout, quantity, time_left}`; commodities → `{id, item:{id}, quantity, unit_price, time_left}`. No `bid` field seen.
- Sizes are **larger than the brief's 50–68k / 9 MB**: busiest Alliance house 111 has 152,375 item listings (15.0 MB) + 102,783 commodity listings (8.6 MB).

| House | Items (listings / MB) | Commodities (listings / MB) |
|---|---|---|
| 110 | 139,133 / 13.6 | 96,124 / 8.0 |
| 111 | 152,375 / 15.0 | 102,783 / 8.6 |
| 112 | 0 | 0 |
| 119 | 37,945 / 3.5 | 32,106 / 2.7 |
| 123 | 33,310 / 3.2 | 32,502 / 2.7 |

Node 22 timings for house 111 items (proxy for the Worker): fetch 472 ms; **stream parse 531 ms, heap +11 MB** vs JSON.parse 106 ms, **heap +48 MB**. Streaming plus one house per invocation (D-002) stays well inside 128 MB. Worker CPU per house: record from the first deployed run's logs.

## 4. Item metadata coverage (`/data/wow/item/{id}`, static-forever-us)

| Group | Checked | Missing | % |
|---|---|---|---|
| Equipped | 18 | 7 | 38.9 |
| AH sample (50 listings × 8 files) | 296 | 72 | 24.3 |

Missing includes both Forever-specific ids (279833, 273030, 274655) and old classic ids (832, 9807, 9447). The versioned namespace (`static-1.60.1_70399-forever-us`) also 404s for 279833.
**Mitigation:** the equipment response already embeds name/quality/type/stats for equipped items, so seed `items` from it (`source = 'profile'`). A fallback source is still needed for AH and bag items, and for item level everywhere.

## Changes to the plan
- Seed `items` from equipment payloads; keep the fallback-source decision open for AH/bag items (brief open question).
- `avg_item_level` can't come from the API. Compute it from item metadata once an item-level source exists, or drop it.
- D-004 partly resolved: `known_recipes` gives recipe ids. Reagents still need `/data/wow/recipe/{id}` (not tested yet).
- D-009: decide which Alliance house(s) to price.
- `AUCTION_HOUSE_MATCH=alliance` verified.
