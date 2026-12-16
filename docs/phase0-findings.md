# Phase 0 findings

> Fill this in after running `spike/`. Exit criterion: this note plus the
> fixtures in `spike/fixtures/` (non-private ones) are committed.

Run date: ____ · Region: ____ · Client build: 1.60.1?

## 1. Character profile (client credentials)

| Endpoint | Status | Notes (shape differences vs retail, missing fields) |
|---|---|---|
| summary | | |
| equipment | | |
| quests / quests/completed | | |
| reputations | | |
| professions | | Known recipe ids present? (D-004) |
| statistics / achievements / collections / titles / specializations | | |
| character-media | | |
| ruleset index / ruleset 1 | | |

## 2. OAuth + gold

- Token `expires_in`: ____ · refresh token issued: yes/no
- `/profile/user/wow`: status ____, characters listed: ____
- protected-character `money` returned: **yes/no** → keep addon either way (brief)

## 3. Auctions

- Houses (id → name): …
- Alliance house naming / match regex for `AUCTION_HOUSE_MATCH`: ____
- Listing fields (`buyout`, `unit_price`, `bid`, `time_left`, …): ____
- Busiest Alliance house: ____ listings, ____ MB; stream-parse ____ ms (heap +____ MB) vs JSON.parse ____ ms (heap +____ MB)
- Worker CPU per house (from first deployed run's logs): ____ ms

## 4. Item metadata coverage

| Group | Checked | Missing | % |
|---|---|---|---|
| Equipped | | | |
| Extra (bags) | | | |
| AH sample | | | |

Fallback source decision: ____

## Changes to the plan
- …
