import type { Point } from "./api";

export interface DayChange {
  /** Day key, e.g. "2026-12-15". */
  day: string;
  /** Last balance seen that day. */
  close: number;
  /** close minus the previous day's close (null for the first day with data). */
  change: number | null;
}

/**
 * Daily net change from a ts-ascending balance series: each day's closing
 * balance minus the previous day-with-data's close. Days without uploads are
 * skipped, not zero-filled (no upload is not the same as no change).
 */
export function dailyChanges(points: readonly Point[], dayKey: (ts: number) => string): DayChange[] {
  const closes = new Map<string, number>();
  for (const p of points) {
    const k = dayKey(p.ts);
    closes.delete(k); // keep insertion order = order of the day's last point
    closes.set(k, p.v);
  }
  const out: DayChange[] = [];
  let prev: number | null = null;
  for (const [day, close] of closes) {
    out.push({ day, close, change: prev == null ? null : close - prev });
    prev = close;
  }
  return out;
}

/** Local-calendar day key (the viewer's time zone). */
export const localDay = (ts: number) => {
  const d = new Date(ts * 1000);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
