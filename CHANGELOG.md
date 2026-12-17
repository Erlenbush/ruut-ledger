# Changelog

## [0.2.0] — 2026-12-17

Phases 1–4: character history, auction profit, the addon gold ledger and Web Push alerts, plus CI. Not yet deployed.

### Backend
- **Character poller** — equipment (as validity ranges), reputations, professions and completed quests, each written only when its payload hash changes; quest baseline imported without fake dates.
- **Metadata** — items (with icons and vendor prices; 404s marked and retried weekly) and all known recipes with reagents.
- **Auctions** — tracked items = watchlist + gear + latest bags/bank + recipe reagents and outputs; hourly min/p10/median per house.
- **`/api/ingest`** — 1 MB cap, schema validation, SHA-256 dedupe, GUID/name character matching, idempotent gold and inventory writes, timestamp sanity checks.
- **Inventory snapshots** — empty containers are real snapshots; bags and bank tracked separately (D-012).
- **Web Push** — RFC 8291 `aes128gcm` + VAPID; watchlist below/above rules on min_buyout with a 6 h cooldown; expired devices removed (D-011, D-013).
- **Daily maintenance** — metadata refresh and inventory rollup.

### API
- `/api/characters`, `/api/characters/:slug`, `/api/characters/:slug/inventory`, `/api/houses`, `/api/items`, `/api/items/:id`, `/api/profit`, `/api/watchlist`, `/api/push`, `/api/push/subscription`, `/api/push/test`, `/api/alerts`, `/api/status`.
- **Security headers** (CSP, nosniff, COOP, no-referrer) on every response; **CSRF guard** on API writes (D-015).

### Frontend
- **Character** — paper-doll gear, level chart, reputations and professions with sparklines, recent quests, gear changes.
- **Auctions** — house picker, profit cards with reagents, item search, item price chart and per-house table, watchlist with alert prices.
- **Gold** — balance chart, daily net change, bags & bank with values.
- **More** — notification enable/test/disable (iOS Home Screen guidance), recent alerts, data-source health.
- **PWA** — service worker (cache-first assets, network-first API with offline banner), icons, push and resubscribe handlers.

### Addon and uploader
- **RuutLedger addon** — money log, bags and bank per character; works with `C_Container` or legacy container APIs.
- **Uploader** — stdlib Python; Lua SavedVariables parser, deterministic JSON, Access service-token headers, resend while unmatched, stops on permanent rejections, https only.
- **Windows installer** — copies addon and uploader, writes a user-only config, registers a logon scheduled task.

### Tests
- 69 Vitest tests including integration tests on local D1/R2 with real API fixtures, a cross-language ingest contract fixture, and an RFC 8291 test-vector oracle for push encryption; 14 Python tests; addon harness for both container APIs.

### Infrastructure
- **CI** — typecheck, build, all test suites, contract-fixture freshness; deploy (migrations first) on main once Cloudflare secrets are set and placeholders are filled.

## [0.1.1] — 2026-12-16

Phase 0 results against the live Forever API (steps 1, 3 and 4).

### Backend
- **Character poll** stores `surname`; schema comments now reflect verified shapes (no item level in Forever).
- **Auction schemas** verified: `buyout` on item houses, `unit_price` on commodities, empty houses omit `auctions`.

### Tests
- **Fixture tests** against the real profile, auction index and auction samples.

### Tooling
- Spike accepts `BLIZZARD_ACCESS_TOKEN` to skip the token exchange.

### Docs
- `docs/phase0-findings.md` filled in; decisions D-009 (which Alliance house) and D-010 (no item level) added, D-004 updated.

## [0.1.0] — 2026-12-16

Project scaffold and phase 0 API spike.

### Infrastructure
- **Worker project** — React 19 + Vite 8 SPA, Hono 5 API, cron and queue handlers in one Worker; D1, R2 and Queues bindings; `workers_dev` and preview URLs disabled.
- **D1 schema** — all tables from the brief plus `auction_houses`, `ingest_log` and `endpoint_status`.

### Backend
- **Access JWT verification** on every request, assets included; service tokens limited to `/api/ingest`.
- **Blizzard client** — Forever namespaces, verbatim paths (trailing slash), token cache, 401 refresh, 429 backoff, Result-typed errors.
- **Character poll** — profile summary snapshot written to D1 + R2 only when its hash changes.
- **Auction pipeline** — hourly fan-out of matching houses to a queue; one house per consumer invocation; streaming parse into unit-weighted min/p10/median for tracked items; gzipped raw archive to R2.
- **Per-endpoint health** recorded for panel-level degradation.

### Frontend
- **Mobile shell** — bottom tab bar, data-source status panel, PWA manifest.

### Tests
- Money formatting, weighted quantiles and aggregation, Blizzard client quirks, streaming parse (including truncated-body rejection).

### Tooling
- **Phase 0 spike scripts** — profile fixtures, OAuth gold probe, auction timing, item coverage.
