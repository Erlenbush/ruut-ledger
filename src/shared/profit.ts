/**
 * Profession profit per craft (phase 2).
 *
 * Reagent cost: auction p10 when the item has auction data, otherwise the
 * vendor purchase price (flagged as an estimate: the API's purchase_price
 * exists for items no vendor sells, so it is only a fallback).
 * Output value: auction p10 × crafted quantity, minus the auction house cut
 * (5% at faction houses; the deposit is refunded on sale).
 */

export interface PriceInfo {
  p10: number | null;
  minBuyout: number | null;
  quantity: number;
}

export interface RecipeInput {
  recipeId: number;
  name: string;
  craftedItemId: number | null;
  craftedQty: number | null;
  reagents: { itemId: number; quantity: number }[];
}

export interface ReagentCost {
  itemId: number;
  quantity: number;
  unit: number | null;
  source: "ah" | "vendor" | "none";
}

export interface RecipeProfit {
  recipeId: number;
  name: string;
  craftedItemId: number | null;
  reagents: ReagentCost[];
  cost: number | null;
  value: number | null; // after AH cut
  profit: number | null;
  marginPct: number | null;
  estimated: boolean; // some reagent priced from vendor fallback
  missing: number[]; // items with no price at all
}

export function computeProfit(
  r: RecipeInput,
  prices: ReadonlyMap<number, PriceInfo>,
  vendor: ReadonlyMap<number, number | null>,
  ahCutBps: number,
): RecipeProfit {
  const missing: number[] = [];
  let estimated = false;
  const reagents: ReagentCost[] = r.reagents.map(({ itemId, quantity }) => {
    const ah = prices.get(itemId)?.p10 ?? null;
    if (ah != null) return { itemId, quantity, unit: ah, source: "ah" };
    const v = vendor.get(itemId) ?? null;
    if (v != null && v > 0) {
      estimated = true;
      return { itemId, quantity, unit: v, source: "vendor" };
    }
    missing.push(itemId);
    return { itemId, quantity, unit: null, source: "none" };
  });
  const cost = missing.length ? null : reagents.reduce((s, x) => s + x.unit! * x.quantity, 0);

  let value: number | null = null;
  if (r.craftedItemId != null) {
    const p = prices.get(r.craftedItemId)?.p10 ?? null;
    if (p == null) missing.push(r.craftedItemId);
    else value = Math.floor((p * (r.craftedQty ?? 1) * (10_000 - ahCutBps)) / 10_000);
  }
  const profit = cost != null && value != null ? value - cost : null;
  return {
    recipeId: r.recipeId,
    name: r.name,
    craftedItemId: r.craftedItemId,
    reagents,
    cost,
    value,
    profit,
    marginPct: profit != null && cost ? Math.round((profit / cost) * 1000) / 10 : null,
    estimated,
    missing,
  };
}

/** Sort: known profit desc, then partial results, then unpriceable. */
export function sortProfits<T extends RecipeProfit>(rows: T[]): T[] {
  return [...rows].sort((a, b) => {
    if (a.profit != null && b.profit != null) return b.profit - a.profit;
    if (a.profit != null) return -1;
    if (b.profit != null) return 1;
    return a.name.localeCompare(b.name);
  });
}
