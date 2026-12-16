import { describe, expect, it } from "vitest";
import { formatCopper, splitCopper } from "../src/shared/money";

describe("formatCopper", () => {
  it.each([
    [0, "0c"],
    [7, "7c"],
    [100, "1s"],
    [10_000, "1g"],
    [10_001, "1g 0s 1c"],
    [123_456, "12g 34s 56c"],
    [12_340_000, "1,234g"],
    [-250, "-2s 50c"],
  ])("%i -> %s", (c, s) => expect(formatCopper(c)).toBe(s));

  it("rejects non-integers", () => {
    expect(() => splitCopper(1.5)).toThrow(RangeError);
  });
});
