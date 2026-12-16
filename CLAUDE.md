# Ruut Ledger — Agent Guidelines

Private single-user WoW: Forever tracker on Cloudflare. Read `docs/brief.md` for
scope and `docs/decisions.md` before changing architecture; add a `D-NNN` entry
for any new deviation from the brief.

## Architecture
- **One Worker** (`src/worker/index.ts`): Hono routes, `scheduled` (3 crons), `queue` consumer. Serves the SPA via `env.ASSETS` *after* the Access check.
- **Crons:** `5 * * * *` character poll · `20 * * * *` auction fan-out → queue · `40 3 * * *` maintenance. Cron strings in `wrangler.jsonc` and the `switch` in `index.ts` must match exactly.
- **Queue** `ruut-ledger-auctions`: one house per message/invocation (D-002). Keep `max_batch_size: 1`, `max_concurrency: 1`.
- **D1** history (`migrations/`), **R2** raw payloads (`characters/…` kept, `auctions/…` 7-day lifecycle).
- **Client** `src/client/`: React 19, mobile-first. Colors come from `src/client/tokens.ts` only; item quality colors are for item names only.

## Rules
- **The Forever API is undocumented.** Every endpoint can 404 or change shape. Use `BlizzardClient.get` (returns a Result, never throws), validate with loose zod schemas, record outcomes with `recordEndpoint`, and let each panel degrade on its own. Never hard-code auction house IDs.
- **Pass API paths verbatim.** `/data/wow/ruleset/1/auctions/` needs its trailing slash.
- **Write only on change** (hash or value comparison). The API returns only current state.
- **Money is integer copper** everywhere; format only in the UI (`src/shared/money.ts`).
- **Auction parsing streams** (`streamListings`), never `JSON.parse` of a full house: 128 MB isolate. Keep per-listing data only for tracked items.
- **User OAuth tokens** live only for the duration of the callback request. Never persist them, never use them in cron.
- **Security:** don't weaken `requireAccess`, `workers_dev: false`, `preview_urls: false` or `run_worker_first: true`. The Blizzard secret never reaches the client. `DEV_BYPASS_ACCESS` works only on localhost hostnames.
- Field names marked UNVERIFIED come from retail. Replace them with phase-0 fixture shapes (`spike/fixtures/`) and add a test against the fixture when you do.

## Commands
```bash
npm test            # vitest (pure logic + worker modules with mocked fetch)
npm run build       # tsc -b (worker, client, node projects) + vite build
npm run dev         # local Worker + SPA; fire crons via /cdn-cgi/handler/scheduled?cron=...
npm run cf-typegen  # after any wrangler.jsonc change
```
Always run `npm test && npm run build` before committing.

## Tooling notes
- `@cloudflare/vite-plugin` pinned to 1.x on purpose (D-003). Don't run `cf migrate`.
- vitest 5; no `@cloudflare/vitest-pool-workers` yet (D-006).
- Don't store the global `fetch` as a method (`this.fetchImpl = fetch`); workerd throws "Illegal invocation". Wrap it in an arrow function.
- `@streamparser/json` auto-ends when the top-level value closes; guard `end()` with `isEnded`.

## Versioning
Semver. Bump `README.md` (title + **Current version** line), `package.json` and `CHANGELOG.md` together. MAJOR bumps need Stephen's approval.
