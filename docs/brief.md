# Forever Ledger brief: Ruut Kit utilities site

Dec 16, 2026 · @Stephen

## Objective and scope

Build a private, single-user web app for Ruut Kit (Alliance, PvP ruleset) that records gear, progression, professions, gold and auction prices over time, readable on PC and phone. Existing tools already show the current state of a character; this one earns its place by keeping **history**, putting everything on one page, and watching prices for the items Ruut farms or crafts.

**Character constants (verify in phase 0):**

| Field | Value |
| --- | --- |
| Region | US (assumed; confirm) |
| Character slug | `ruut-kit` (name-surname, lowercase) |
| Ruleset | 1 = PvP (US/EU ID per community notes) |
| Faction | Alliance |
| Namespaces | `static-forever-us`, `dynamic-forever-us`, `profile-forever-us` |

**In scope:** character snapshots and history; Alliance auction house prices; profession profit; gold ledger; price alerts to the phone; account-wide character list for alts later.

**Out of scope:** other users, public profiles, guild tools, anything that automates in-game actions.

**Done when:**

- The dashboard loads on a phone over LTE in under 2 seconds.
- Character data is polled hourly and shows 30+ days of history for level, reputations, professions and gold.
- Watched auction prices are no more than about 1 hour old.
- Gold matches the in-game value as of the last logout or `/reload`.
- Running cost stays at the $5/month Workers Paid plan plus the domain.

“Forever Ledger” is already the name of a CurseForge addon, so pick a different project name before registering a domain.

## Verified API facts and constraints

Blizzard has not documented the Forever API. Everything here comes from community testing between Nov 5 and Dec 1, 2026 and can change without notice, so the app must treat every endpoint as optional and degrade per panel.

| Area | Status | Notes that shape the build |
| --- | --- | --- |
| Character profile + sub-endpoints | Works | `/profile/wow/character/ruut-kit/{equipment, quests, reputations, professions, statistics, achievements, collections, titles, specializations}`. Client-credentials token is enough. Visible only from level 10 and after a logout. |
| Privacy toggle | Required | Battle.net Account Settings → Privacy → Game Data & Profile → Community Sites and Apps must be on, or the profile 404s. |
| Character media | Works, lags | Can 404 for up to about 12 hours after the profile appears. Cache the last good render. |
| Account profile | Works, user token | `/profile/user/wow` lists every Forever character. Can trail the character profile by 20–40 minutes. |
| User tokens | 24 hours, no refresh | Blizzard issues no refresh tokens. Use user tokens only during an interactive sign-in, never in cron jobs. |
| Gold (protected character) | Untested on Forever | Retail exposes money only through the user-token protected-character endpoint. Test once in phase 0, but plan on the addon. |
| Rulesets | Works | Replace realms. `/data/wow/ruleset/index` and `/data/wow/ruleset/{id}`. Realm endpoints 404. |
| Auctions | Works | `/data/wow/ruleset/1/auctions/` (trailing slash required) → house list; then `/auctions/{houseId}` and `/auctions/{houseId}/commodities`. 15 houses, 5 per faction plus Blackwater. Every ruleset returns the same houses, so pull once. Busiest houses are 50–68k auctions, about 9 MB. |
| Item metadata | Partial | `/data/wow/item/{id}` 404s for roughly 40% of AH-listed items. Needs a fallback item source. |
| WoW Token, PvP and M+ seasons, realms | 404 | Do not build on these. |

**Cloudflare constraints (Dec 2026 docs):**

- Free plan: 10 ms CPU per Cron Trigger, so it cannot parse a 9 MB auction response. **Workers Paid ($5/month) is required**: 15 minutes of CPU per cron run for intervals of 1 hour or more, 10,000 subrequests per run.
- Memory is 128 MB per isolate on both plans. Parse auctions in one pass and keep only aggregates.
- D1 on Paid: 10 GB per database, 50 million rows written per month included, 2 MB max row size, 100 bound parameters per query.

## Architecture on Cloudflare

One Worker serves the site, accepts uploads and runs the hourly jobs; D1 stores history and R2 stores raw responses.

*Diagram: Only the addon touches your PC; everything else runs in one Worker (system architecture · PC, Cloudflare, Blizzard)*

The only way in is through Access: your browser with your identity, the uploader with a service token. Blizzard is only ever called outbound, by the cron jobs or during a sign-in.

**Schedules (Cron Triggers):**

- `5 * * * *` — character poll: profile and sub-endpoints for each known character; write diffs to D1 and changed payloads to R2.
- `20 * * * *` — auction pull: list houses from the index, then fetch and aggregate one house per invocation so each stays under the 128 MB limit; evaluate watchlist rules and send pushes.
- `40 3 * * *` — daily maintenance: refresh stale item metadata, roll up inventory, prune R2 auction snapshots past 7 days (or use an R2 lifecycle rule).

## Data model

D1 holds the history; R2 holds raw API responses so you can reprocess them later. The rule is to **write only when something changed**. The API only ever returns current state, so these tables turn it into history while keeping row counts small.

| Table | Key columns | Written when |
| --- | --- | --- |
| `characters` | id, slug, name, surname, ruleset\_id, faction, class, race | First seen, or on change |
| `char_snapshots` | character\_id, ts, level, avg\_item\_level, payload\_hash, r2\_key | Hourly, if the payload hash changed |
| `equipment` | character\_id, slot, item\_id, enchant, valid\_from, valid\_to | When a slot’s item changes |
| `reputation_history` | character\_id, faction\_id, standing, value, ts | When the value changes |
| `profession_history` | character\_id, profession\_id, skill, max\_skill, ts | When the skill changes |
| `quest_completions` | character\_id, quest\_id, first\_seen\_ts | When a new quest ID appears |
| `gold_history` | character\_id, copper, ts, source | Each addon upload |
| `inventory` | character\_id, container, item\_id, count, ts | Each addon upload (latest only, plus a daily rollup) |
| `items` | item\_id, name, quality, slot, item\_level, icon, source, fetched\_at | On first sighting; refresh every 30 days |
| `price_hourly` | house\_id, item\_id, hour, min\_buyout, p10, median, quantity | Hourly, only for tracked items |
| `watchlist` | item\_id, rule (below/above), price, last\_alert\_ts | Edited in the UI |
| `push_subscriptions` | endpoint, keys, created\_at | Each device you subscribe |

**Tracked items** = watchlist + reagents and outputs of Ruut’s known recipes + items currently equipped or in bags. That keeps `price_hourly` in the low hundreds of thousands of rows per month instead of 65k rows per hour.

**R2:** raw character JSON on change (kept indefinitely; it’s tiny) and gzipped raw auction snapshots with a 7-day lifecycle rule, for re-parsing if a bug shows up.

All money is stored as integer copper. The UI formats it as g/s/c.

## Features by phase

Each phase ships something usable on its own, and phase 0 decides whether the later phases need changes.

**Phase 0 — API spike (half a day).** Build a throwaway script, not part of the app:

1. Get a client-credentials token and fetch `ruut-kit` profile, equipment, quests, reputations and professions from `profile-forever-us`. Save every response as a fixture.
2. Do one interactive OAuth sign-in (`wow.profile` scope), call `/profile/user/wow`, and follow any `protected_character` link to see whether money is returned. Record the result.
3. Fetch `/data/wow/ruleset/1/auctions/`, identify the 5 Alliance houses by name, and time one full fetch and parse of the busiest Alliance house in a Worker on the Paid plan.
4. Measure item-metadata coverage: what share of Ruut’s equipped and bag item IDs 404 on `/data/wow/item/{id}`.

Exit: a short findings note checked into the repo, and the fixtures used as test data from then on.

**Phase 1 — Character dashboard.** Hourly poller, a character page with a paper-doll gear grid (2D), a reputation list with progress bars and 30-day sparklines, profession bars, recent quest completions, and a level/item-level timeline. Mobile-first layout with bottom tab navigation; installable as a PWA.

**Phase 2 — Auction house and profession profit.** Hourly pull of the Alliance houses Ruut uses, aggregated to `price_hourly` for tracked items. A recipe table: cost of reagents at the current p10 price against the output’s p10 price, minus the auction house cut, sorted by profit per craft. Price chart per item.

**Phase 3 — Addon and gold.** The companion addon and uploader (next section). A gold-over-time chart, bags and bank with estimated value, and a daily net gold change.

**Phase 4 — Alerts.** Watchlist rules (below or above a price) checked after each auction pull, sent as Web Push notifications to the installed PWA, with a cooldown per item.

**Stack:** one Worker serving a React + Vite frontend as static assets, with a Hono API and the cron handlers in the same project; TypeScript throughout; D1 for data, R2 for raw snapshots. Evaluate `@pinta365/blizzard-api` (v0.8.0 added Forever methods) against a thin typed fetch wrapper, and pick based on how it handles the trailing-slash and realmless quirks.

**Design:** generate the dashboard and character screens in Claude Design from this brief before coding the UI. Use a dark parchment-and-gold theme with readable sans-serif body text and item quality colors used only for item names.

## Addon and uploader

Gold, bags and bank only exist in the game client, so a small addon records them and a local uploader sends them to the site. Write your own minimal addon instead of parsing another addon’s saved data, so a third-party update can’t break your pipeline.

**Addon (`RuutLedger` or similar, under 200 lines of Lua):**

- On `PLAYER_LOGIN`, `PLAYER_MONEY`, `BAG_UPDATE_DELAYED`, `BANKFRAME_OPENED` and `PLAYER_LOGOUT`, write a per-character record to its SavedVariables: copper from `GetMoney()`, bag contents, and bank contents when the bank was last opened, all with a server timestamp.
- `GetMoney()` and `PLAYER_MONEY` are confirmed usable on the Forever client ([bff-wow PR #64](https://github.com/Shtian/bff-wow/pull/64)). Confirm the container API name on the 1.60.1 client during phase 3.
- WoW only writes SavedVariables to disk on logout, `/reload` or disconnect. Add a `/rl`-style slash command and accept that gold is as fresh as the last save.

**Uploader (Python, runs on the gaming PC):**

- Watch `<WoW install>/<Forever client folder>/WTF/Account/<ACCOUNT>/SavedVariables/RuutLedger.lua`. Confirm the client folder name on disk; don’t guess it.
- On change, parse the Lua table (for example with `slpp` or `luaparser`), convert it to JSON, and `POST` it to `/api/ingest` with a Cloudflare Access service token in the `CF-Access-Client-Id` / `CF-Access-Client-Secret` headers.
- Make uploads idempotent: send a content hash, and have the Worker ignore duplicates.
- Run it as a Windows Task Scheduler job at logon. No GUI needed.

If the phase 0 test shows the protected-character endpoint returns money for Forever, keep the addon anyway: user tokens expire after 24 hours with no refresh, so API-only gold would only update on days you sign in to the site.

## Security

The whole site sits behind Cloudflare Access, and the Worker checks Access’s JWT itself, so nothing is reachable without your identity or the uploader’s service token.

- **Edge auth:** a Cloudflare Access self-hosted application on the site’s hostname (the Zero Trust Free plan covers up to 50 users). Policy 1: allow your email (one-time PIN or GitHub). Policy 2: a Service Auth policy for the uploader’s service token, scoped to `/api/ingest` only.
- **Defense in depth:** the Worker validates the `Cf-Access-Jwt-Assertion` header against your team’s certs and audience tag on every request. Disable the `workers.dev` route and preview URLs so Access can’t be bypassed.
- **Secrets:** Blizzard client ID and secret, VAPID keys and the Access audience tag go in through `wrangler secret put`. The frontend never sees the Blizzard secret.
- **Battle.net OAuth:** authorization-code flow with a random `state` checked on callback and an exact redirect URI. Use the user token during the callback request to discover characters and probe gold, then discard it. Don’t persist a credential that can’t be refreshed anyway.
- **Ingest:** reject bodies over 1 MB, validate with a schema (zod), dedupe by content hash, and log rejects.
- **Blizzard API use:** cache static data aggressively, back off on 429s, and keep polling at hourly granularity.

## Manual setup tasks

These are the steps you have to do yourself, before or alongside Claude Code’s work, in Obsidian Tasks syntax ready to paste. The first four block phase 0.

```markdown
- [ ] Turn on Battle.net Privacy > Game Data & Profile > Community Sites and Apps #wowforever ⏫
- [ ] Log Ruut Kit out once at level 10+ so the profile appears in the API #wowforever ⏫
- [ ] Create a Battle.net API client at develop.battle.net; set redirect URI to https://<host>/auth/callback #wowforever ⏫
- [ ] Upgrade the Cloudflare account to Workers Paid ($5/mo) #wowforever ⏫
- [ ] Confirm region (US) and find the Forever client folder name under the WoW install #wowforever
- [ ] Pick a project name (not "Forever Ledger") and a hostname on a domain already in Cloudflare #wowforever
- [ ] Create Zero Trust Access app for the hostname: allow-email policy + service-token policy for /api/ingest #wowforever
- [ ] Create the Access service token; store ID and secret in the uploader's local config, not in git #wowforever
- [ ] Store secrets with wrangler secret put (Blizzard ID/secret, VAPID keys, Access AUD) #wowforever
- [ ] Disable workers.dev route and preview URLs for the Worker #wowforever
- [ ] Run phase 0 spike and review its findings note before starting phase 1 #wowforever
- [ ] Generate dashboard + character screens in Claude Design from this brief #wowforever
- [ ] Install the addon in the Forever AddOns folder; register the uploader as a logon task #wowforever
- [ ] Install the PWA on the phone and allow notifications #wowforever
```

## Risks and open questions

| Risk | Effect | Mitigation |
| --- | --- | --- |
| Blizzard changes or pulls the undocumented Forever endpoints | Panels go blank | Each panel degrades on its own; raw snapshots in R2; fixtures from phase 0 keep tests green |
| Item metadata missing for about 40% of items | Gear and price views show bare IDs | Fallback item source (open question below); show the ID with a “pending” icon and retry later |
| Auction parse hits the 128 MB memory cap | Cron run fails | Streaming JSON parse, one house per invocation, aggregate as you go |
| Gold is only as fresh as the last SavedVariables write | Ledger lags play sessions | Show “as of” times next to gold; slash command to save |
| Auction houses or rulesets get restructured | Wrong prices | Discover houses from the index every run instead of hard-coding IDs |

**Open questions:**

- Does the protected-character endpoint return money for Forever? (Answered in phase 0.)
- Which item data source fills the 40% gap without scraping a site whose terms forbid it? Candidates: a DB2 export of the 1.60.1 build, or an item database that offers an API. Decide after phase 0 measures the gap for Ruut’s own items.
- Is region US? (Assumed.)

## Sources

- [WoW: Forever API — what works so far (Blizzard API forum, Nov 5 – Dec 1, 2026)](https://us.forums.blizzard.com/en/blizzard/t/wow-forever-api-what-works-so-far-plus-a-ts-client/60334)
- [WoW: Forever API namespace thread (Blizzard API forum)](https://us.forums.blizzard.com/en/blizzard/t/world-of-warcraft-forever-api-namespace/59774)
- [Forever character profile 404 and the privacy setting (Blizzard API forum)](https://us.forums.blizzard.com/en/blizzard/t/wow-forever-api-character-profile-returns-http-404/60709)
- [WoW: Forever notes, checked Dec 1, 2026 (pinta.land)](https://blizzard.pinta.land/forever/)
- [Battle.net tokens last 24 hours with no refresh (Blizzard API forum)](https://us.forums.blizzard.com/en/blizzard/t/oauth-api-refresh-token/559)
- [Cloudflare Workers limits](https://developers.cloudflare.com/workers/platform/limits/) · [Workers pricing](https://developers.cloudflare.com/workers/platform/pricing/) · [D1 limits](https://developers.cloudflare.com/d1/platform/limits/)
- [Cloudflare Access plans](https://www.cloudflare.com/plans/sase-zero-trust.md)
- [bff-wow PR #64: GetMoney on Forever](https://github.com/Shtian/bff-wow/pull/64)
