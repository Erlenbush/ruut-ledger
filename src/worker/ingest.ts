import { z } from "zod";
import { sha256Hex } from "./blizzard";
import { insertMany, nowSec, runBatched } from "./db";

/**
 * POST /api/ingest: the uploader's copy of the addon's SavedVariables
 * (contract fixture: uploader/tests/fixtures/ingest-payload.json).
 *
 * - Body capped at MAX_BODY, checked on Content-Length and on the bytes read.
 * - Dedupe on the SHA-256 of the raw body; only fully accepted uploads count,
 *   so an upload with an unknown character is applied again on resend.
 * - Characters map by addon GUID, else by name (case-insensitive, same faction),
 *   binding the GUID on the first unambiguous match.
 * - Every write is idempotent, so replaying an upload changes nothing.
 */

export const MAX_BODY = 1_000_000;
/** Earliest plausible timestamp (2024-01-01) and allowed clock skew into the future. */
const MIN_TS = 1_704_067_200;
const MAX_SKEW = 86_400;

const int = z.number().int();
const pairs = z.array(z.tuple([int.positive(), int.positive()])).max(2_000);

const CharacterUpload = z.object({
  guid: z.string().regex(/^Player-\d+-[0-9A-Fa-f]+$/).max(48),
  name: z.string().min(1).max(32),
  level: int.min(1).max(200).nullish(),
  class: z.string().max(32).nullish(),
  faction: z.string().max(32).nullish(),
  money: int.min(0).max(Number.MAX_SAFE_INTEGER),
  moneyTs: int.min(0),
  moneyLog: z.array(z.tuple([int.min(0), int.min(0)])).max(5_000),
  bags: pairs.nullable(),
  bagsTs: int.min(0).nullish(),
  bank: pairs.nullable(),
  bankTs: int.min(0).nullish(),
});

export const IngestPayload = z.object({
  schema: z.literal(1),
  addonSchema: int.nullish(),
  uploader: z.string().max(32),
  characters: z.array(CharacterUpload).max(50),
});
export type IngestPayload = z.infer<typeof IngestPayload>;

export interface IngestCharacterResult {
  guid: string;
  name: string;
  slug: string | null;
  gold: number;
  inventory: { bags: number | null; bank: number | null };
  dropped: number;
}

export interface IngestResult {
  ok: true;
  duplicate: boolean;
  hash: string;
  unmatched: string[];
  characters: IngestCharacterResult[];
}

export class IngestError extends Error {
  constructor(
    readonly status: 400 | 413 | 415,
    message: string,
  ) {
    super(message);
  }
}

/** Read at most `max` bytes; throws 413 past it (Content-Length can be absent or wrong). */
export async function readCapped(req: Request, max = MAX_BODY): Promise<Uint8Array<ArrayBuffer>> {
  const declared = Number(req.headers.get("Content-Length") ?? NaN);
  if (declared > max) throw new IngestError(413, `body over ${max} bytes`);
  if (!req.body) return new Uint8Array();
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel();
      throw new IngestError(413, `body over ${max} bytes`);
    }
    chunks.push(value);
  }
  const out = new Uint8Array(size);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.byteLength;
  }
  return out;
}

async function logIngest(env: Env, hash: string, now: number, status: string, detail: string) {
  await env.DB.prepare(
    `INSERT INTO ingest_log (content_hash, received_at, status, detail) VALUES (?, ?, ?, ?)
     ON CONFLICT(content_hash) DO UPDATE SET received_at = excluded.received_at, status = excluded.status, detail = excluded.detail`,
  )
    .bind(hash, now, status, detail.slice(0, 2000))
    .run();
}

async function matchCharacter(env: Env, c: z.infer<typeof CharacterUpload>): Promise<{ id: number; slug: string } | null> {
  const byGuid = await env.DB.prepare("SELECT id, slug FROM characters WHERE addon_guid = ?").bind(c.guid).first<{ id: number; slug: string }>();
  if (byGuid) return byGuid;
  const { results } = await env.DB.prepare(
    `SELECT id, slug, faction FROM characters WHERE lower(name) = lower(?) AND addon_guid IS NULL`,
  )
    .bind(c.name)
    .all<{ id: number; slug: string; faction: string }>();
  const faction = c.faction?.toUpperCase();
  const candidates = faction ? results.filter((r) => r.faction.toUpperCase() === faction) : results;
  if (candidates.length !== 1) return null;
  const hit = candidates[0]!;
  await env.DB.prepare("UPDATE characters SET addon_guid = ? WHERE id = ?").bind(c.guid, hit.id).run();
  return { id: hit.id, slug: hit.slug };
}

/** Write one character's upload in one D1 batch (one transaction). Returns rows applied. */
async function applyCharacter(env: Env, characterId: number, c: z.infer<typeof CharacterUpload>, now: number) {
  const db = env.DB;
  const stmts: D1PreparedStatement[] = [];
  const ok = (ts: number | null | undefined): ts is number => ts != null && ts >= MIN_TS && ts <= now + MAX_SKEW;
  let dropped = 0;

  // Gold: log entries plus the current value; one value per second, the last one wins.
  const bySecond = new Map<number, number>();
  for (const [ts, copper] of [...c.moneyLog, [c.moneyTs, c.money] as [number, number]]) {
    if (!ok(ts)) {
      dropped++;
      continue;
    }
    bySecond.delete(ts); // re-insert so iteration order follows the last write
    bySecond.set(ts, copper);
  }
  const gold = [...bySecond].map(([ts, copper]) => [characterId, copper, ts, "addon"] as const);
  stmts.push(...insertMany(db, "INSERT OR REPLACE INTO gold_history (character_id, copper, ts, source)", gold));

  const inventory: IngestCharacterResult["inventory"] = { bags: null, bank: null };
  for (const container of ["bags", "bank"] as const) {
    const items = c[container];
    const ts = c[`${container}Ts`];
    if (items == null) continue;
    if (!ok(ts)) {
      dropped++;
      continue;
    }
    const seen = await db.prepare("SELECT 1 FROM inventory_snapshots WHERE character_id = ? AND container = ? AND ts = ?")
      .bind(characterId, container, ts)
      .first();
    if (seen) {
      inventory[container] = 0;
      continue;
    }
    const merged = new Map<number, number>();
    for (const [id, n] of items) merged.set(id, (merged.get(id) ?? 0) + n);
    // Stub unknown items so the metadata job resolves names and icons.
    stmts.push(
      ...insertMany(db, "INSERT OR IGNORE INTO items (item_id, source, api_status, fetched_at)", [...merged.keys()].map((id) => [id, "pending", "pending", 0])),
      ...insertMany(db, "INSERT OR REPLACE INTO inventory (character_id, container, item_id, count, ts)", [...merged].map(([id, n]) => [characterId, container, id, n, ts])),
      db.prepare("INSERT OR IGNORE INTO inventory_snapshots (character_id, container, ts) VALUES (?, ?, ?)").bind(characterId, container, ts),
    );
    inventory[container] = merged.size;
  }
  await runBatched(db, stmts, 500);
  return { gold: gold.length, inventory, dropped };
}

export async function ingest(env: Env, raw: Uint8Array<ArrayBuffer>, now = nowSec()): Promise<IngestResult> {
  const hash = await sha256Hex(raw);
  const prior = await env.DB.prepare("SELECT status FROM ingest_log WHERE content_hash = ?").bind(hash).first<string>("status");
  if (prior === "accepted") return { ok: true, duplicate: true, hash, unmatched: [], characters: [] };

  let parsed: IngestPayload;
  try {
    parsed = IngestPayload.parse(JSON.parse(new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(raw)));
  } catch (e) {
    const detail = e instanceof z.ZodError ? z.prettifyError(e) : e instanceof Error ? e.message : String(e);
    await logIngest(env, hash, now, "rejected", detail);
    throw new IngestError(400, `invalid payload: ${detail}`);
  }

  const characters: IngestCharacterResult[] = [];
  const unmatched: string[] = [];
  for (const c of parsed.characters) {
    const match = await matchCharacter(env, c);
    if (!match) {
      unmatched.push(c.name);
      characters.push({ guid: c.guid, name: c.name, slug: null, gold: 0, inventory: { bags: null, bank: null }, dropped: 0 });
      continue;
    }
    const applied = await applyCharacter(env, match.id, c, now);
    characters.push({ guid: c.guid, name: c.name, slug: match.slug, ...applied });
  }

  const status = unmatched.length ? "partial" : "accepted";
  await logIngest(env, hash, now, status, JSON.stringify({ uploader: parsed.uploader, unmatched, characters: characters.map((c) => [c.name, c.gold]) }));
  return { ok: true, duplicate: false, hash, unmatched, characters };
}
