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
  first_seen  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL
);

CREATE TABLE char_snapshots (
  character_id   INTEGER NOT NULL REFERENCES characters(id),
  ts             INTEGER NOT NULL,
  level          INTEGER,
  avg_item_level INTEGER,
  payload_hash   TEXT NOT NULL,             -- sha-256 of canonical profile JSON
  r2_key         TEXT NOT NULL,
  PRIMARY KEY (character_id, ts)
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
  standing     TEXT NOT NULL,
  value        INTEGER NOT NULL,
  ts           INTEGER NOT NULL,
  PRIMARY KEY (character_id, faction_id, ts)
);

CREATE TABLE profession_history (
  character_id  INTEGER NOT NULL REFERENCES characters(id),
  profession_id INTEGER NOT NULL,
  skill         INTEGER NOT NULL,
  max_skill     INTEGER NOT NULL,
  ts            INTEGER NOT NULL,
  PRIMARY KEY (character_id, profession_id, ts)
);

CREATE TABLE quest_completions (
  character_id  INTEGER NOT NULL REFERENCES characters(id),
  quest_id      INTEGER NOT NULL,
  first_seen_ts INTEGER NOT NULL,
  PRIMARY KEY (character_id, quest_id)
);

CREATE TABLE gold_history (
  character_id INTEGER NOT NULL REFERENCES characters(id),
  copper       INTEGER NOT NULL,
  ts           INTEGER NOT NULL,            -- in-game server time of the record
  source       TEXT NOT NULL,               -- 'addon' | 'api'
  PRIMARY KEY (character_id, ts, source)
);

CREATE TABLE inventory (
  character_id INTEGER NOT NULL REFERENCES characters(id),
  container    TEXT NOT NULL,               -- 'bags' | 'bank' | bag index
  item_id      INTEGER NOT NULL,
  count        INTEGER NOT NULL,
  ts           INTEGER NOT NULL,
  PRIMARY KEY (character_id, container, item_id, ts)
);

-- Idempotent addon uploads: the uploader sends a content hash.
CREATE TABLE ingest_log (
  content_hash TEXT PRIMARY KEY,
  received_at  INTEGER NOT NULL,
  status       TEXT NOT NULL,               -- 'accepted' | 'rejected'
  detail       TEXT
);

CREATE TABLE items (
  item_id    INTEGER PRIMARY KEY,
  name       TEXT,
  quality    TEXT,
  slot       TEXT,
  item_level INTEGER,
  icon       TEXT,
  source     TEXT NOT NULL,                 -- 'blizzard' | fallback source name | 'pending'
  fetched_at INTEGER NOT NULL
);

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
  rule          TEXT NOT NULL CHECK (rule IN ('below', 'above')),
  price         INTEGER NOT NULL,           -- copper per unit
  last_alert_ts INTEGER,
  PRIMARY KEY (item_id, rule)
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
