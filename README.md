# Ruut Ledger — v0.1.1

**Current version:** 0.1.1 (phase 0: API spike results)

Private, single-user web app for **Ruut Kit** (WoW: Forever, US, ruleset 1 PvP, Alliance):
character history, Alliance auction prices, profession profit, a gold ledger and
price alerts to the phone. One Cloudflare Worker (React SPA + Hono API + cron +
queue consumer), D1 for history, R2 for raw snapshots, behind Cloudflare Access.

- Brief: [`docs/brief.md`](docs/brief.md)
- Decision log (where this repo deviates from the brief and why): [`docs/decisions.md`](docs/decisions.md)
- Phase 0 findings (fill in after running the spike): [`docs/phase0-findings.md`](docs/phase0-findings.md)
- Manual setup tasks (Obsidian Tasks): [`docs/tasks.md`](docs/tasks.md)

## Status

| Phase | State |
|---|---|
| 0 — API spike | Steps 1, 3, 4 done (`docs/phase0-findings.md`); step 2 (OAuth gold) must run on your PC |
| 1 — Character dashboard | Skeleton: profile snapshot-on-change poller, status panel, tab shell |
| 2 — AH + profession profit | Skeleton: house fan-out via Queues, streaming aggregation into `price_hourly` |
| 3 — Addon + gold | Not started (`/api/ingest` returns 501) |
| 4 — Alerts | Not started |

## Layout

```
src/worker/        Worker: Hono app, Access JWT check, Blizzard client, cron + queue jobs
src/client/        React SPA (mobile-first, bottom tabs)
src/shared/        Pure logic shared by both (money formatting, auction aggregation)
migrations/        D1 schema
spike/             Phase 0 throwaway scripts (Node 22, run on your PC)
test/              Vitest (pure logic + worker modules with mocked fetch)
docs/              Brief, decisions, findings, tasks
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
```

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
npm run deploy
```
