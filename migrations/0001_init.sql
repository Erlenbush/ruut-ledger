-- ruut-ledger initial schema. See docs/brief.md "Data model".
-- Rule: write only when something changed. All money is integer copper.
-- Timestamps are unix epoch seconds (UTC).

CREATE TABLE characters (
  id          INTEGER PRIMARY KEY,          -- Blizzard character id
  slug        TEXT NOT NULL UNIQUE,         -- e.g. 'ruut-kit'
  name        TEXT NOT NULL,
  surname     TEXT,
  ruleset_id  INTEGER NOT NULL,
  faction     TEXT NOT NULL,
  class       TEXT,
  race        TEXT,
  addon_guid  TEXT UNIQUE,                  -- UnitGUID from the addon, bound on first name match
  first_seen  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL
);

CREATE TABLE char_snapshots (
  character_id   INTEGER NOT NULL REFERENCES characters(id),
  ts             INTEGER NOT NULL,
  level          INTEGER,
  experience     INTEGER,
  avg_item_level INTEGER,                   -- NULL: Forever API has no item level (D-010)
  payload_hash   TEXT NOT NULL,             -- sha-256 of canonical profile JSON
  r2_key         TEXT NOT NULL,
  PRIMARY KEY (character_id, ts)
);

-- Last-seen hash per (character, endpoint): skip all work when unchanged.
CREATE TABLE payload_hashes (
  character_id INTEGER NOT NULL REFERENCES characters(id),
  endpoint     TEXT NOT NULL,
  hash         TEXT NOT NULL,
  ts           INTEGER NOT NULL,
  r2_key       TEXT NOT NULL,
  PRIMARY KEY (character_id, endpoint)
);

-- Slowly-changing dimension: one open row (valid_to IS NULL) per slot.
CREATE TABLE equipment (
  character_id INTEGER NOT NULL REFERENCES characters(id),
  slot         TEXT NOT NULL,
  item_id      INTEGER NOT NULL,
  enchant      TEXT,
  valid_from   INTEGER NOT NULL,
  valid_to     INTEGER,
  PRIMARY KEY (character_id, slot, valid_from)
);
CREATE UNIQUE INDEX equipment_open ON equipment(character_id, slot) WHERE valid_to IS NULL;

CREATE TABLE reputation_history (
  character_id INTEGER NOT NULL REFERENCES characters(id),
  faction_id   INTEGER NOT NULL,
  faction_name TEXT NOT NULL,
  standing     TEXT NOT NULL,               -- 'Honored'
  tier         INTEGER NOT NULL,
  raw          INTEGER NOT NULL,            -- total reputation, monotonic within a tier ladder
  value        INTEGER NOT NULL,            -- progress within the current tier
  max          INTEGER NOT NULL,            -- size of the current tier
  ts           INTEGER NOT NULL,
  PRIMARY KEY (character_id, faction_id, ts)
);

CREATE TABLE profession_history (
  character_id  INTEGER NOT NULL REFERENCES characters(id),
  profession_id INTEGER NOT NULL,
  name          TEXT NOT NULL,
  kind          TEXT NOT NULL,              -- 'primary' | 'secondary'
  skill         INTEGER NOT NULL,
  max_skill     INTEGER NOT NULL,
  ts            INTEGER NOT NULL,
  PRIMARY KEY (character_id, profession_id, ts)
);

-- first_seen_ts = 0 marks the baseline import (completed before tracking began).
CREATE TABLE quest_completions (
  character_id  INTEGER NOT NULL REFERENCES characters(id),
  quest_id      INTEGER NOT NULL,
  first_seen_ts INTEGER NOT NULL,
  PRIMARY KEY (character_id, quest_id)
);
CREATE INDEX quest_completions_recent ON quest_completions(character_id, first_seen_ts);

CREATE TABLE quests (
  quest_id INTEGER PRIMARY KEY,
  name     TEXT NOT NULL
);

CREATE TABLE character_recipes (
  character_id  INTEGER NOT NULL REFERENCES characters(id),
  recipe_id     INTEGER NOT NULL,
  profession_id INTEGER NOT NULL,
  first_seen_ts INTEGER NOT NULL,           -- 0 = baseline import
  PRIMARY KEY (character_id, recipe_id)
);

CREATE TABLE recipes (
  recipe_id       INTEGER PRIMARY KEY,
  name            TEXT NOT NULL,
  crafted_item_id INTEGER,                  -- NULL for non-crafting "recipes" (gathering, fishing)
  crafted_qty     REAL,
  status          TEXT NOT NULL,            -- 'ok' | 'missing' (API 404) | 'pending'
  fetched_at      INTEGER NOT NULL
);

CREATE TABLE recipe_reagents (
  recipe_id INTEGER NOT NULL REFERENCES recipes(recipe_id),
  item_id   INTEGER NOT NULL,
  quantity  INTEGER NOT NULL,
  PRIMARY KEY (recipe_id, item_id)
);
CREATE INDEX recipe_reagents_item ON recipe_reagents(item_id);

CREATE TABLE gold_history (
  character_id INTEGER NOT NULL REFERENCES characters(id),
  copper       INTEGER NOT NULL,
  ts           INTEGER NOT NULL,            -- in-game server time of the record
  source       TEXT NOT NULL,               -- 'addon' | 'api'
  PRIMARY KEY (character_id, ts, source)
);

CREATE TABLE inventory (
  character_id INTEGER NOT NULL REFERENCES characters(id),
  container    TEXT NOT NULL,               -- 'bags' | 'bank'
  item_id      INTEGER NOT NULL,
  count        INTEGER NOT NULL,
  ts           INTEGER NOT NULL,
  PRIMARY KEY (character_id, container, item_id, ts)
);

-- One row per scanned container, so an emptied bank is a real (empty) snapshot
-- rather than "no data". Latest contents = inventory rows at the latest snapshot ts.
CREATE TABLE inventory_snapshots (
  character_id INTEGER NOT NULL REFERENCES characters(id),
  container    TEXT NOT NULL,
  ts           INTEGER NOT NULL,
  PRIMARY KEY (character_id, container, ts)
);

CREATE VIEW inventory_latest AS
  SELECT i.character_id, i.container, i.item_id, i.count, i.ts FROM inventory i
  JOIN (SELECT character_id, container, MAX(ts) AS ts FROM inventory_snapshots GROUP BY character_id, container) l
    ON l.character_id = i.character_id AND l.container = i.container AND l.ts = i.ts;

-- Idempotent addon uploads: the uploader sends a content hash.
CREATE TABLE ingest_log (
  content_hash TEXT PRIMARY KEY,
  received_at  INTEGER NOT NULL,
  status       TEXT NOT NULL,               -- 'accepted' | 'rejected'
  detail       TEXT
);

-- source: 'blizzard' (item endpoint) > 'profile' (equipment payload) > 'recipe'
-- (reagent/crafted names) > 'pending'. 'missing' = item endpoint 404s; retried weekly.
CREATE TABLE items (
  item_id        INTEGER PRIMARY KEY,
  name           TEXT,
  quality        TEXT,
  slot           TEXT,
  item_level     INTEGER,
  icon           TEXT,
  purchase_price INTEGER,                   -- vendor buy price (copper), for vendor-sold reagents
  sell_price     INTEGER,                   -- vendor sell price (copper)
  source         TEXT NOT NULL,
  api_status     TEXT NOT NULL DEFAULT 'pending', -- 'ok' | 'missing' | 'pending'
  fetched_at     INTEGER NOT NULL
);
CREATE INDEX items_refresh ON items(api_status, fetched_at);

CREATE TABLE auction_houses (
  house_id   INTEGER PRIMARY KEY,
  name       TEXT NOT NULL,
  faction    TEXT,                          -- derived from index; NULL if unknown
  seen_at    INTEGER NOT NULL
);

CREATE TABLE price_hourly (
  house_id   INTEGER NOT NULL,
  item_id    INTEGER NOT NULL,
  hour       INTEGER NOT NULL,              -- epoch seconds, truncated to the hour
  min_buyout INTEGER,                       -- copper per unit
  p10        INTEGER,
  median     INTEGER,
  quantity   INTEGER NOT NULL,
  PRIMARY KEY (house_id, item_id, hour)
) WITHOUT ROWID;
CREATE INDEX price_hourly_item ON price_hourly(item_id, hour);

CREATE TABLE watchlist (
  item_id       INTEGER NOT NULL,
  rule          TEXT NOT NULL CHECK (rule IN ('below', 'above', 'track')),
  price         INTEGER NOT NULL DEFAULT 0, -- copper per unit (ignored for 'track')
  created_at    INTEGER NOT NULL,
  last_alert_ts INTEGER,
  PRIMARY KEY (item_id, rule)
);

-- Sent pushes, for the alert history view and cooldown auditing.
CREATE TABLE alert_log (
  item_id  INTEGER NOT NULL,
  rule     TEXT NOT NULL,
  price    INTEGER NOT NULL,                -- observed price that triggered it
  house_id INTEGER NOT NULL,
  ts       INTEGER NOT NULL,
  sent     INTEGER NOT NULL                 -- number of devices delivered to
);

CREATE TABLE push_subscriptions (
  endpoint   TEXT PRIMARY KEY,
  keys       TEXT NOT NULL,                 -- JSON {p256dh, auth}
  created_at INTEGER NOT NULL
);

-- Panel health: per-endpoint last success/failure so each panel degrades on its own.
CREATE TABLE endpoint_status (
  endpoint     TEXT PRIMARY KEY,
  last_ok      INTEGER,
  last_error   INTEGER,
  last_status  INTEGER,
  last_message TEXT
);
