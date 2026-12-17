# Ruut Ledger — v0.2.0

**Current version:** 0.2.0 (phases 1–4 built and tested locally; not yet deployed)

Private, single-user web app for **Ruut Kit** (WoW: Forever, US, ruleset 1 PvP, Alliance):
character history, Alliance auction prices, profession profit, a gold ledger and
price alerts to the phone. One Cloudflare Worker (React SPA + Hono API + cron +
queue consumer), D1 for history, R2 for raw snapshots, behind Cloudflare Access.

- Brief: [`docs/brief.md`](docs/brief.md)
- Decision log (where this repo deviates from the brief and why): [`docs/decisions.md`](docs/decisions.md)
- Phase 0 findings: [`docs/phase0-findings.md`](docs/phase0-findings.md)
- Addon and uploader: [`uploader/README.md`](uploader/README.md)
- Manual setup tasks (Obsidian Tasks): [`docs/tasks.md`](docs/tasks.md)

## Status

| Phase | State |
|---|---|
| 0 — API spike | Steps 1, 3, 4 done (`docs/phase0-findings.md`); step 2 (OAuth gold probe) is optional now that the addon covers gold |
| 1 — Character dashboard | Done: change-only history for profile, gear, reputations, professions, quests; paper-doll gear, level chart, sparklines |
| 2 — AH + profession profit | Done: queue fan-out, streaming aggregation, profit for all 74 known recipes, item price chart, watchlist |
| 3 — Addon + gold | Done: addon, uploader + Windows installer, `/api/ingest`, gold history, daily change, bags & bank value |
| 4 — Alerts | Done: Web Push (RFC 8291/8292), below/above rules with cooldown, alert history |
| Deploy | Waiting on the Cloudflare setup in [`docs/tasks.md`](docs/tasks.md); CI deploys automatically once its secrets exist |

Verified locally against the live API (character poll, metadata, all Alliance
houses priced, uploads, valuation). Not verifiable from the build sandbox:
real push delivery to a phone and the WoW client itself (see tasks).

## Layout

```
src/worker/        Worker: Hono app, Access JWT + CSRF checks, Blizzard client, ingest, push, cron + queue jobs
src/client/        React SPA (mobile-first, bottom tabs), service worker in public/sw.js
src/shared/        Pure logic shared by both (money, auction quantiles, profit, gold change, API types)
migrations/        D1 schema
addon/             RuutLedger WoW addon (Lua 5.1) + stubbed-API test harness
uploader/          SavedVariables uploader (Python stdlib) + Windows installer
scripts/           vapid-keys.mjs
spike/             Phase 0 scripts and real API fixtures
test/              Vitest: pure logic, worker modules, integration (local D1/R2 via getPlatformProxy)
docs/              Brief, decisions, findings, tasks
.github/workflows/ CI: build, all tests, contract check; deploy on main when secrets are set
```

## Develop

Node 22 (`.nvmrc`).

```bash
npm ci
cp .dev.vars.example .dev.vars          # DEV_BYPASS_ACCESS=1 works on localhost only
npm run db:migrate:local
npm run dev                             # Vite + workerd
curl "http://localhost:5173/cdn-cgi/handler/scheduled?cron=5+*+*+*+*"   # fire a cron locally
npm test && npm run build               # always both before pushing
python3 -I -m unittest discover -s uploader/tests && lua5.1 addon/test/harness.lua
```

Local end-to-end with real data: put a client-credentials token in `.dev.vars`
as `BLIZZARD_ACCESS_TOKEN`, then `npm run build && npx vite preview` and fire
`/cdn-cgi/handler/scheduled?cron=5+*+*+*+*` (characters) and `cron=20+*+*+*+*`
(auctions; the local queue consumer runs them).

## Phase 0 spike

```bash
cp spike/.env.example spike/.env        # fill in Blizzard client id/secret
npm run spike:token                     # step 1: profile + sub-endpoints → spike/fixtures/
npm run spike:oauth                     # step 2: interactive sign-in, gold probe (private fixtures)
npm run spike:auctions                  # step 3: house list + fetch/parse timing
npm run spike:items                     # step 4: item metadata coverage
```

Then write up `docs/phase0-findings.md` and commit the non-private fixtures.

## Deploy (first time)

See `docs/tasks.md` for the full ordered checklist. Short version:

```bash
npx wrangler d1 create ruut-ledger                  # paste database_id into wrangler.jsonc
npx wrangler r2 bucket create ruut-ledger-raw
npx wrangler r2 bucket lifecycle add ruut-ledger-raw expire-auctions auctions/ --expire-days 7
npx wrangler queues create ruut-ledger-auctions
npx wrangler queues create ruut-ledger-auctions-dlq
npm run db:migrate:remote
for s in BLIZZARD_CLIENT_ID BLIZZARD_CLIENT_SECRET ACCESS_AUD; do npx wrangler secret put $s; done
npm run vapid:keys                                  # then put VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT
npm run deploy                                      # or push to main with CLOUDFLARE_API_TOKEN/ACCOUNT_ID set in GitHub
```
