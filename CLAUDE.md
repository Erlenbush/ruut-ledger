# Ruut Ledger — Agent Guidelines

Private single-user WoW: Forever tracker on Cloudflare. Read `docs/brief.md` for
scope and `docs/decisions.md` before changing architecture; add a `D-NNN` entry
for any new deviation from the brief.

## Architecture
- **One Worker** (`src/worker/index.ts`): Hono routes, `scheduled` (3 crons), `queue` consumer. Serves the SPA via `env.ASSETS` *after* the Access check.
- **Crons:** `5 * * * *` character poll · `20 * * * *` auction fan-out → queue · `40 3 * * *` maintenance. Cron strings in `wrangler.jsonc` and the `switch` in `index.ts` must match exactly.
- **Queue** `ruut-ledger-auctions`: one house per message/invocation (D-002). Keep `max_batch_size: 1`, `max_concurrency: 1`.
- **D1** history (`migrations/`), **R2** raw payloads (`characters/…` kept, `auctions/…` 7-day lifecycle).
- **Client** `src/client/`: React 19, mobile-first. Colors come from `src/client/tokens.ts` (chart series, item quality) and CSS variables in `styles.css` (UI); item quality colors are for item names only. Charts follow the dataviz method: series colors validated on the dark surface, step lines, crosshair tooltip, table toggle.
- **Addon → site:** `addon/` writes SavedVariables; `uploader/` posts them to `/api/ingest` with an Access service token. `uploader/tests/fixtures/ingest-payload.json` is the cross-language contract; CI fails if it is stale (`uploader/README.md`).
- **Push** (`src/worker/push.ts`): RFC 8291 `aes128gcm` only (D-011). Alerts run at the end of each house's queue job (D-013).

## Rules
- **The Forever API is undocumented.** Every endpoint can 404 or change shape. Use `BlizzardClient.get` (returns a Result, never throws), validate with loose zod schemas, record outcomes with `recordEndpoint`, and let each panel degrade on its own. Never hard-code auction house IDs.
- **Pass API paths verbatim.** `/data/wow/ruleset/1/auctions/` needs its trailing slash.
- **Write only on change** (hash or value comparison). The API returns only current state.
- **Money is integer copper** everywhere; format only in the UI (`src/shared/money.ts`).
- **Auction parsing streams** (`streamListings`), never `JSON.parse` of a full house: 128 MB isolate. Keep per-listing data only for tracked items.
- **User OAuth tokens** live only for the duration of the callback request. Never persist them, never use them in cron.
- **Security:** don't weaken `requireAccess`, the CSRF guard (D-015), the CSP, `workers_dev: false`, `preview_urls: false` or `run_worker_first: true`. The Blizzard secret, VAPID private key and service-token secret never reach the client or git. `DEV_BYPASS_ACCESS` works only on localhost hostnames.
- **Ingest is idempotent:** every write in `ingest.ts` must be safe to replay; only fully accepted uploads are deduped.
- **Inventory:** read the `inventory_latest` view; write a row to `inventory_snapshots` for every scanned container, even an empty one (D-012).
- Field names marked UNVERIFIED come from retail. Replace them with phase-0 fixture shapes (`spike/fixtures/`) and add a test against the fixture when you do.

## Commands
```bash
npm test            # vitest: pure logic, worker modules, integration on local D1/R2 (test/integration/harness.ts)
npm run build       # tsc -b (worker, client, node, test projects) + vite build
python3 -I -m unittest discover -s uploader/tests
lua5.1 addon/test/harness.lua && lua5.1 addon/test/harness.lua legacy
npm run dev         # local Worker + SPA; fire crons via /cdn-cgi/handler/scheduled?cron=...
npm run cf-typegen  # after any wrangler.jsonc change
```
Always run `npm test && npm run build` before committing. If `tsc -b` passes but CI fails, run `npx tsc -b --force`: incremental build info can hide errors.
CI (`.github/workflows/ci.yml`) runs everything above; deploy runs only on main with Cloudflare secrets set.

## Tooling notes
- `@cloudflare/vite-plugin` pinned to 1.x on purpose (D-003). Don't run `cf migrate`.
- vitest 5; no `@cloudflare/vitest-pool-workers` yet (D-006). Integration tests use wrangler `getPlatformProxy`; tests that need a fresh database call `createTestEnv()`.
- Files under `test/` (outside `test/worker`, `test/integration`) compile with Node types, not workers types; put Web Crypto oracles there.
- Headless Chromium checks: use `channel: 'chromium'` (new headless); the old mode reports notification permission as denied.
- Don't store the global `fetch` as a method (`this.fetchImpl = fetch`); workerd throws "Illegal invocation". Wrap it in an arrow function.
- `@streamparser/json` auto-ends when the top-level value closes; guard `end()` with `isEnded`.

## Versioning
Semver. Bump `README.md` (title + **Current version** line), `package.json` and `CHANGELOG.md` together. MAJOR bumps need Stephen's approval.
