import { describe, expect, it } from "vitest";
import { AuctionAggregator } from "../../src/shared/auctionAggregate";
import { streamListings } from "../../src/worker/jobs/auctions";

function chunked(text: string, size = 7): ReadableStream<Uint8Array> {
  const bytes = new TextEncoder().encode(text);
  let i = 0;
  return new ReadableStream({
    pull(ctrl) {
      if (i >= bytes.length) return ctrl.close();
      ctrl.enqueue(bytes.slice(i, (i += size)));
    },
  });
}

const doc = JSON.stringify({
  _links: { self: { href: "x" } },
  auctions: [
    { id: 1, item: { id: 10 }, buyout: 500, quantity: 5 },
    { id: 2, item: { id: 10 }, unit_price: 90, quantity: 2 },
    { id: 3, item: { id: 99 }, buyout: 1, quantity: 1 },
    { id: 4, quantity: 1 }, // malformed: no item
  ],
});

describe("streamListings", () => {
  it("aggregates items and commodities across arbitrary chunk boundaries", async () => {
    const agg = new AuctionAggregator(new Set([10]));
    const { bad } = await streamListings(chunked(doc), agg);
    expect(bad).toBe(1);
    expect(agg.seen).toBe(3);
    expect(agg.results()).toEqual([{ itemId: 10, minBuyout: 90, p10: 90, median: 100, quantity: 7 }]);
  });

  it("throws on a truncated body so no partial prices are stored", async () => {
    const agg = new AuctionAggregator(new Set([10]));
    await expect(streamListings(chunked(doc.slice(0, -10)), agg)).rejects.toThrow();
  });
});
