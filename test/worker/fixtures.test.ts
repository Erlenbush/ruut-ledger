import { describe, expect, it } from "vitest";
import { AuctionAggregator } from "../../src/shared/auctionAggregate";
import { HouseIndex, streamListings } from "../../src/worker/jobs/auctions";
import { ProfileSummary } from "../../src/worker/jobs/characters";

import summary from "../../spike/fixtures/character-summary.json";
import index from "../../spike/fixtures/auctions-index.json";
import items110 from "../../spike/fixtures/auctions-110-sample.json";
import commodities110 from "../../spike/fixtures/auctions-110-commodities-sample.json";

// Phase 0 fixtures (real Forever responses, 2026-12-16).
const FX: Record<string, { body?: unknown; sample?: unknown }> = {
  "character-summary": summary,
  "auctions-index": index,
  "auctions-110-sample": items110,
  "auctions-110-commodities-sample": commodities110,
};
const fx = (name: string) => FX[name]!;

describe("phase 0 fixtures", () => {
  it("character summary parses with the fields the poller stores", () => {
    const p = ProfileSummary.parse(fx("character-summary").body);
    expect(p).toMatchObject({ id: 9710797, name: "Ruut", surname: "Kit", faction: { type: "ALLIANCE" } });
    expect(p.level).toBeTypeOf("number");
    expect(p.average_item_level).toBeUndefined(); // Forever omits it
  });

  it("auction index lists 15 houses, 5 matching /alliance/i", () => {
    const idx = HouseIndex.parse(fx("auctions-index").body);
    expect(idx.auctions).toHaveLength(15);
    expect(idx.auctions.filter((h) => /alliance/i.test(h.name))).toHaveLength(5);
  });

  for (const name of ["auctions-110-sample", "auctions-110-commodities-sample"]) {
    it(`${name} listings all pass the listing schema`, async () => {
      const sample = fx(name).sample as unknown as Array<{ item: { id: number } }>;
      const agg = new AuctionAggregator(new Set(sample.map((l) => l.item.id)));
      const body = new Response(JSON.stringify({ auctions: sample })).body!;
      const { bad } = await streamListings(body, agg);
      expect(bad).toBe(0);
      expect(agg.seen).toBe(sample.length);
      expect(agg.results().every((r) => r.minBuyout !== null && r.minBuyout > 0)).toBe(true);
    });
  }

  it("an empty house (no auctions key) yields nothing without error", async () => {
    const agg = new AuctionAggregator(new Set([1]));
    const { bad } = await streamListings(new Response(JSON.stringify({ _links: {}, id: 112 })).body!, agg);
    expect(bad).toBe(0);
    expect(agg.seen).toBe(0);
  });
});
