import { describe, expect, it } from "vitest";
import { computeProfit, sortProfits, type PriceInfo } from "../src/shared/profit";

const p = (p10: number): PriceInfo => ({ p10, minBuyout: p10, quantity: 1 });
const recipe = { recipeId: 1, name: "Potion", craftedItemId: 100, craftedQty: 1, reagents: [{ itemId: 1, quantity: 2 }, { itemId: 2, quantity: 1 }] };

describe("computeProfit", () => {
  it("prices reagents and output from AH p10 and applies the cut", () => {
    const r = computeProfit(recipe, new Map([[1, p(10)], [2, p(30)], [100, p(100)]]), new Map(), 500);
    expect(r).toMatchObject({ cost: 50, value: 95, profit: 45, marginPct: 90, estimated: false, missing: [] });
  });
  it("falls back to vendor price and flags the estimate", () => {
    const r = computeProfit(recipe, new Map([[1, p(10)], [100, p(100)]]), new Map([[2, 4]]), 500);
    expect(r).toMatchObject({ cost: 24, estimated: true });
    expect(r.reagents[1]).toMatchObject({ source: "vendor", unit: 4 });
  });
  it("reports missing prices instead of guessing", () => {
    const r = computeProfit(recipe, new Map([[1, p(10)]]), new Map(), 500);
    expect(r).toMatchObject({ cost: null, value: null, profit: null, missing: [2, 100] });
  });
  it("multiplies by crafted quantity", () => {
    const r = computeProfit({ ...recipe, craftedQty: 5 }, new Map([[1, p(1)], [2, p(1)], [100, p(100)]]), new Map(), 0);
    expect(r.value).toBe(500);
  });
  it("sorts known profit first", () => {
    const a = computeProfit({ ...recipe, recipeId: 2, name: "B" }, new Map(), new Map(), 500);
    const b = computeProfit(recipe, new Map([[1, p(1)], [2, p(1)], [100, p(100)]]), new Map(), 500);
    expect(sortProfits([a, b]).map((x) => x.recipeId)).toEqual([1, 2]);
  });
});
