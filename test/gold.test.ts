import { describe, expect, it } from "vitest";
import { dailyChanges } from "../src/shared/gold";

const utcDay = (ts: number) => new Date(ts * 1000).toISOString().slice(0, 10);
const D = 86400;

describe("dailyChanges", () => {
  it("uses each day's last balance and differences consecutive days with data", () => {
    const pts = [
      { ts: 0, v: 100 },
      { ts: 3600, v: 150 },
      { ts: D + 10, v: 120 },
      { ts: D + 20, v: 90 },
      { ts: 3 * D, v: 400 }, // day 2 has no uploads: skipped, not zero
    ];
    expect(dailyChanges(pts, utcDay)).toEqual([
      { day: "1970-01-01", close: 150, change: null },
      { day: "1970-01-02", close: 90, change: -60 },
      { day: "1970-01-04", close: 400, change: 310 },
    ]);
  });

  it("is empty for no points", () => {
    expect(dailyChanges([], utcDay)).toEqual([]);
  });
});
