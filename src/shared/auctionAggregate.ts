/**
 * One-pass auction aggregation. Only tracked items keep per-listing data, so
 * memory stays proportional to tracked listings, not the whole 50-68k house.
 *
 * Prices are per unit in copper. A listing of N units at buyout B contributes
 * N units at B/N each, so percentiles are unit-weighted (what a buyer of the
 * cheapest p% of supply would pay), not listing-weighted.
 */

export interface AuctionListing {
  itemId: number;
  /** Total buyout for the stack in copper; null/0 = bid-only listing. */
  buyout: number | null;
  quantity: number;
}

export interface ItemPriceStats {
  itemId: number;
  minBuyout: number | null;
  p10: number | null;
  median: number | null;
  /** All listed units, including bid-only listings. */
  quantity: number;
}

export class AuctionAggregator {
  private readonly listings = new Map<number, Array<[unitPrice: number, qty: number]>>();
  private readonly quantities = new Map<number, number>();
  public seen = 0;

  constructor(private readonly tracked: ReadonlySet<number>) {}

  add(l: AuctionListing): void {
    this.seen++;
    if (!this.tracked.has(l.itemId)) return;
    if (!Number.isFinite(l.quantity) || l.quantity <= 0) return;
    this.quantities.set(l.itemId, (this.quantities.get(l.itemId) ?? 0) + l.quantity);
    if (!l.buyout || l.buyout <= 0) return;
    const unit = Math.round(l.buyout / l.quantity);
    let arr = this.listings.get(l.itemId);
    if (!arr) this.listings.set(l.itemId, (arr = []));
    arr.push([unit, l.quantity]);
  }

  results(): ItemPriceStats[] {
    const out: ItemPriceStats[] = [];
    for (const [itemId, quantity] of this.quantities) {
      const arr = this.listings.get(itemId);
      if (!arr || arr.length === 0) {
        out.push({ itemId, minBuyout: null, p10: null, median: null, quantity });
        continue;
      }
      arr.sort((a, b) => a[0] - b[0]);
      out.push({
        itemId,
        minBuyout: arr[0]![0],
        p10: weightedQuantile(arr, 0.1),
        median: weightedQuantile(arr, 0.5),
        quantity,
      });
    }
    return out;
  }
}

/**
 * Lower weighted quantile over (value, weight) pairs sorted by value:
 * the smallest value whose cumulative weight reaches q of the total.
 */
export function weightedQuantile(sorted: ReadonlyArray<readonly [number, number]>, q: number): number {
  if (sorted.length === 0) throw new RangeError("empty input");
  if (q < 0 || q > 1) throw new RangeError(`quantile out of range: ${q}`);
  const total = sorted.reduce((s, [, w]) => s + w, 0);
  const target = Math.max(q * total, Number.MIN_VALUE);
  let cum = 0;
  for (const [v, w] of sorted) {
    cum += w;
    if (cum >= target) return v;
  }
  return sorted[sorted.length - 1]![0];
}
