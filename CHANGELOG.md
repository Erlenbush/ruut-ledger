# Changelog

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
