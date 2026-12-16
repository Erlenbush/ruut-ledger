/** D1 helpers. D1 allows at most 100 bound parameters per statement. */
export const MAX_PARAMS = 100;

export const nowSec = () => Math.floor(Date.now() / 1000);

/**
 * Build multi-row INSERT statements, chunked to stay under the parameter cap.
 * `head` is everything before VALUES, `tail` anything after (e.g. ON CONFLICT ...).
 */
export function insertMany(
  db: D1Database,
  head: string,
  rows: ReadonlyArray<ReadonlyArray<unknown>>,
  tail = "",
): D1PreparedStatement[] {
  if (rows.length === 0) return [];
  const cols = rows[0]!.length;
  if (cols > MAX_PARAMS) throw new RangeError(`row has ${cols} columns`);
  const per = Math.floor(MAX_PARAMS / cols);
  const tuple = `(${Array(cols).fill("?").join(", ")})`;
  const out: D1PreparedStatement[] = [];
  for (let i = 0; i < rows.length; i += per) {
    const chunk = rows.slice(i, i + per);
    for (const r of chunk) if (r.length !== cols) throw new RangeError("ragged rows");
    out.push(db.prepare(`${head} VALUES ${chunk.map(() => tuple).join(", ")} ${tail}`).bind(...chunk.flat()));
  }
  return out;
}

/** Run statements in D1 batches (each batch is one implicit transaction). */
export async function runBatched(db: D1Database, stmts: D1PreparedStatement[], size = 200): Promise<void> {
  for (let i = 0; i < stmts.length; i += size) await db.batch(stmts.slice(i, i + size));
}
