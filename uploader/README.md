# Addon and uploader

WoW can't make network calls, so gold, bags and bank reach the site in two steps:

1. **`addon/RuutLedger`** records them into `SavedVariables\RuutLedger.lua`.
   WoW writes that file only on **logout, `/reload` or disconnect**. `/rl` saves now (it reloads the UI);
   `/rl info` prints the client's interface number.
2. **`uploader/uploader.py`** (Python 3.9+, stdlib only) watches that file and POSTs it to
   `/api/ingest` with a Cloudflare Access **service token**. Identical content is sent once.

## Install on Windows

```powershell
powershell -ExecutionPolicy Bypass -File uploader\install.ps1 -SiteUrl https://<your-hostname>
```

It asks which `_flavor_` folder is WoW: Forever, copies the addon there, installs the uploader to
`%LOCALAPPDATA%\RuutLedger\uploader`, prompts for the service token (input hidden) into
`%APPDATA%\RuutLedger\config.ini` (ACL: only you), does one visible test upload, and registers the
scheduled task **RuutLedger Uploader** (at logon, hidden, restarts on failure).
Re-run to update. `-Uninstall` removes the task and uploader files.

Log: `%APPDATA%\RuutLedger\uploader.log` (rotates at 1 MB).

## Manual / other OS

```ini
# ~/.config/ruut-ledger/config.ini   (or RUUT_LEDGER_SITE_URL etc. env vars)
[ruut-ledger]
site_url = https://<your-hostname>
client_id = <CF-Access-Client-Id>
client_secret = <CF-Access-Client-Secret>
saved_variables = /path/to/WTF/Account/*/SavedVariables/RuutLedger.lua
```

```bash
python3 uploader/uploader.py --dry-run   # print the payload, send nothing
python3 uploader/uploader.py --once      # one upload, exit code 0 on success
python3 uploader/uploader.py             # watch (polls every 15 s)
```

## What the site does with it

| Upload result | Meaning | Uploader behaviour |
|---|---|---|
| `duplicate: true` | same bytes as an earlier accepted upload | nothing to do |
| `unmatched: [names]` | the site has not polled that character yet | resends within an hour |
| HTTP 400 / 413 / 415 | bad payload, over 1 MB, wrong type | logs it, waits for the file to change |
| HTML instead of JSON | Access answered with a login page: wrong token or policy | retries with backoff |

Characters are matched by name (case-insensitive, same faction) on first upload, then by the addon's GUID.

## Tests

```bash
python3 -I -m unittest discover -s uploader/tests   # parser, payload contract, HTTP behaviour
lua5.1 addon/test/harness.lua                        # addon against stubbed WoW APIs
```

`uploader/tests/fixtures/ingest-payload.json` is the cross-language contract: the Worker's
`test/integration/ingest.test.ts` ingests the same file. If the addon's format changes, regenerate both:

```bash
lua5.1 addon/test/harness.lua modern uploader/tests/fixtures/RuutLedger.lua
python3 -I uploader/tests/regen_contract.py
```
