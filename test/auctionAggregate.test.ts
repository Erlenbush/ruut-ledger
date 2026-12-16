import { describe, expect, it } from "vitest";
import { AuctionAggregator, weightedQuantile } from "../src/shared/auctionAggregate";

describe("weightedQuantile", () => {
  it("is unit-weighted", () => {
    // 1 unit at 10, 9 units at 100: p10 is 10, median is 100.
    const s: [number, number][] = [[10, 1], [100, 9]];
    expect(weightedQuantile(s, 0.1)).toBe(10);
    expect(weightedQuantile(s, 0.5)).toBe(100);
  });
  it("q=0 returns the minimum", () => {
    expect(weightedQuantile([[5, 2], [9, 1]], 0)).toBe(5);
  });
});

describe("AuctionAggregator", () => {
  it("ignores untracked items and counts every listing seen", () => {
    const a = new AuctionAggregator(new Set([1]));
    a.add({ itemId: 2, buyout: 100, quantity: 1 });
    a.add({ itemId: 1, buyout: 200, quantity: 2 });
    expect(a.seen).toBe(2);
    expect(a.results()).toEqual([{ itemId: 1, minBuyout: 100, p10: 100, median: 100, quantity: 2 }]);
  });

  it("counts bid-only quantity but excludes it from prices", () => {
    const a = new AuctionAggregator(new Set([1]));
    a.add({ itemId: 1, buyout: null, quantity: 5 });
    expect(a.results()).toEqual([{ itemId: 1, minBuyout: null, p10: null, median: null, quantity: 5 }]);
    a.add({ itemId: 1, buyout: 300, quantity: 1 });
    expect(a.results()[0]).toMatchObject({ minBuyout: 300, quantity: 6 });
  });

  it("splits stacks into per-unit prices", () => {
    const a = new AuctionAggregator(new Set([7]));
    a.add({ itemId: 7, buyout: 2000, quantity: 20 }); // 100/unit x20
    a.add({ itemId: 7, buyout: 50, quantity: 1 }); //    50/unit x1
    const [r] = a.results();
    expect(r).toMatchObject({ minBuyout: 50, p10: 100, median: 100, quantity: 21 });
  });
});
