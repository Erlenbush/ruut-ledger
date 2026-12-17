# Manual tasks

Obsidian Tasks syntax. Ordered: each section unblocks the next. ⏫ = blocks going live.
Everything code-side is built and tested; these need your accounts, your PC or your phone.

## Done
- [x] Create the private GitHub repo and install the Claude GitHub App #wowforever ✅ 2026-12-16
- [x] Battle.net privacy setting, Ruut logged out at level 10+, API client created #wowforever ✅ 2026-12-16
- [x] Phase 0 steps 1, 3, 4 against the live API #wowforever ✅ 2026-12-16

## Cloudflare (go live)
- [ ] Upgrade the Cloudflare account to Workers Paid ($5/mo) #wowforever ⏫
- [ ] Pick a hostname on a domain already in Cloudflare; uncomment the `routes` custom_domain entry in wrangler.jsonc #wowforever ⏫
- [ ] `npx wrangler d1 create ruut-ledger`; paste database_id into wrangler.jsonc #wowforever ⏫
- [ ] `npx wrangler r2 bucket create ruut-ledger-raw`, then `npx wrangler r2 bucket lifecycle add ruut-ledger-raw expire-auctions auctions/ --expire-days 7` #wowforever ⏫
- [ ] `npx wrangler queues create ruut-ledger-auctions` and `npx wrangler queues create ruut-ledger-auctions-dlq` #wowforever ⏫
- [ ] Zero Trust → Access → Applications: self-hosted app for the hostname; policy 1 Allow your email; policy 2 Service Auth for path /api/ingest #wowforever ⏫
- [ ] Set ACCESS_TEAM_DOMAIN in wrangler.jsonc to https://<team>.cloudflareaccess.com; copy the app's AUD tag #wowforever ⏫
- [ ] `npx wrangler secret put` BLIZZARD_CLIENT_ID, BLIZZARD_CLIENT_SECRET, ACCESS_AUD #wowforever ⏫
- [ ] `npm run vapid:keys`, then `npx wrangler secret put` VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT (mailto:you) #wowforever ⏫
- [ ] First deploy from the PC (creating a new Worker needs more rights than the CI token should have): `npx wrangler login`, `npm run db:migrate:remote`, `npm run deploy` #wowforever ⏫
- [ ] For later deploys: API token from the "Edit Cloudflare Workers" template, plus Account → D1 → Edit (CI applies migrations); check its permission list before saving. Add GitHub repo secrets CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID #wowforever
- [ ] After first deploy: Workers dashboard shows workers.dev and preview URLs disabled #wowforever
- [ ] After first deploy: open the site, check More → Data sources is green after :05 and :20 past the hour #wowforever
- [ ] After a day: record per-house queue CPU time and D1 row growth in docs/phase0-findings.md (D-008) #wowforever

## Auction house choice (D-009)
- [ ] In game, note the AH price of 3 items; compare with each house on the item page; set AUCTION_HOUSE_IDS in wrangler.jsonc vars to Ruut's house(s) #wowforever

## PC: addon and uploader
- [ ] Access → Service Auth → create a service token "ruut-ledger-uploader"; keep the id and secret for the next step only #wowforever
- [ ] Optional: `npx wrangler secret put INGEST_CLIENT_ID` with the service token's client id (pins ingest to that token) #wowforever
- [ ] Install Python 3.9+ from python.org (tick "Add python.exe to PATH") #wowforever
- [ ] Clone the repo on the PC and run `powershell -ExecutionPolicy Bypass -File uploader\install.ps1 -SiteUrl https://<host>`; pick the Forever folder #wowforever
- [ ] In game: enable RuutLedger at character select; `/rl info` prints the interface number; if it isn't 16001, fix `## Interface` in addon/RuutLedger/RuutLedger.toc #wowforever
- [ ] Open the bank once, then `/rl`; Gold page shows balance, bags and bank within a minute #wowforever

## Phone
- [ ] iPhone: open the site in Safari → Share → Add to Home Screen; open it from the Home Screen icon #wowforever
- [ ] More → Enable notifications → Send test; the notification arrives (this is the one push check the build sandbox could not run) #wowforever
- [ ] Add a "below" price on a watchlist item just above its current price; an alert arrives after the next :20 pull #wowforever

## Housekeeping
- [ ] Re-enter the Blizzard credential in the Claude Code environment settings (the stored one returned 401 "Bad credentials"); only needed for future cloud sessions #wowforever
- [ ] Optional: `npm run spike:oauth` on the PC (phase 0 step 2) if account-wide gold via OAuth is still wanted; the addon already covers Ruut's gold #wowforever
