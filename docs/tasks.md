# Manual tasks

Obsidian Tasks syntax. ⏫ = blocks phase 0. Ordered.

## Blockers for phase 0
- [ ] Create the private GitHub repo `ruut-ledger` (empty, no README) at github.com/new, then tell Claude to push #wowforever ⏫
- [ ] Turn on Battle.net Privacy > Game Data & Profile > Community Sites and Apps #wowforever ⏫
- [ ] Log Ruut Kit out once at level 10+ so the profile appears in the API #wowforever ⏫
- [ ] Create a Battle.net API client at develop.battle.net; add redirect URIs http://localhost:8788/callback (spike) and https://<host>/auth/callback #wowforever ⏫
- [ ] Copy spike/.env.example to spike/.env and fill in the client id/secret #wowforever ⏫
- [ ] Run `npm run spike:token`, `spike:oauth`, `spike:auctions`, `spike:items` on the PC; fill docs/phase0-findings.md #wowforever ⏫

## Cloudflare
- [ ] Upgrade the Cloudflare account to Workers Paid ($5/mo) #wowforever ⏫
- [ ] Pick a hostname on a domain already in Cloudflare; add it as a custom_domain route in wrangler.jsonc #wowforever
- [ ] `wrangler d1 create ruut-ledger`; paste database_id into wrangler.jsonc #wowforever
- [ ] `wrangler r2 bucket create ruut-ledger-raw` and add lifecycle rule: `wrangler r2 bucket lifecycle add ruut-ledger-raw expire-auctions auctions/ --expire-days 7` #wowforever
- [ ] `wrangler queues create ruut-ledger-auctions` and `ruut-ledger-auctions-dlq` #wowforever
- [ ] Create Zero Trust Access app for the hostname: allow-email policy + service-token policy for /api/ingest #wowforever
- [ ] Set ACCESS_TEAM_DOMAIN in wrangler.jsonc to https://<team>.cloudflareaccess.com #wowforever
- [ ] Create the Access service token; store ID and secret in the uploader's local config, not in git #wowforever
- [ ] `wrangler secret put` BLIZZARD_CLIENT_ID, BLIZZARD_CLIENT_SECRET, ACCESS_AUD (+ INGEST_CLIENT_ID optional) #wowforever
- [ ] After first deploy: confirm workers.dev and preview URLs show disabled in the dashboard #wowforever
- [ ] After first deploy: record per-house Worker CPU time from logs in docs/phase0-findings.md #wowforever

## Later
- [ ] Confirm region (US) and find the Forever client folder name under the WoW install #wowforever
- [ ] Generate dashboard + character screens in Claude Design from the brief #wowforever
- [ ] Install the addon in the Forever AddOns folder; register the uploader as a logon task #wowforever
- [ ] Install the PWA on the phone and allow notifications #wowforever
