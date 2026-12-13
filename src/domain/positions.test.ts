import { describe, expect, it } from "vitest";
import { derivePosition, latestOpeningByInstrument } from "./positions";
import type { OpeningPosition, Trade } from "./types";

function trade(partial: Partial<Trade> & Pick<Trade, "side" | "tradedAt">): Trade {
  return {
    id: crypto.randomUUID(),
    instrumentId: "sh510300",
    priceMilli: 4_067,
    quantity: 1000,
    minCommissionCent: 500,
    commissionPpm: 250,
    stampDutyPpm: 500,
    tags: [],
    createdAt: partial.tradedAt,
    updatedAt: partial.tradedAt,
    syncState: "local",
    ...partial,
  };
}

describe("positions", () => {
  it("derives a position from buys with fees", () => {
    const position = derivePosition("sh510300", [trade({ side: "buy", tradedAt: 1 })]);
    expect(position.quantity).toBe(1000);
    expect(position.costMilli).toBe(4_072_000);
    expect(position.unitCostMilli).toBe(4_072);
    expect(position.realizedMilli).toBe(0);
  });

  it("applies the opening anchor and excludes backfilled trades", () => {
    const opening: OpeningPosition = {
      id: "o1",
      instrumentId: "sh510300",
      effectiveAt: 1000,
      quantity: 1000,
      costMilli: 4_072_000,
      createdAt: 1000,
      updatedAt: 1000,
      syncState: "local",
    };
    const trades = [
      trade({ side: "buy", tradedAt: 500 }),
      trade({ side: "buy", tradedAt: 2000 }),
      trade({ side: "sell", tradedAt: 3000, quantity: 500, priceMilli: 4_100 }),
    ];
    const position = derivePosition("sh510300", trades, opening);
    expect(position.quantity).toBe(1500);
    expect(position.costMilli).toBe(6_108_000);
    expect(position.unitCostMilli).toBe(4_072);
    expect(position.realizedMilli).toBe(7_970);
    expect(position.historicalTradeCount).toBe(1);
    expect(position.tradeCount).toBe(2);
  });

  it("allows negative positions and zeroes cost", () => {
    const position = derivePosition("sh510300", [
      trade({ side: "buy", tradedAt: 1 }),
      trade({ side: "sell", tradedAt: 2, quantity: 2000, priceMilli: 4_100 }),
    ]);
    expect(position.quantity).toBe(-1000);
    expect(position.costMilli).toBe(0);
    expect(position.unitCostMilli).toBe(0);
  });

  it("uses the latest opening when duplicates exist", () => {
    const openings: OpeningPosition[] = [
      {
        id: "o1",
        instrumentId: "sh510300",
        effectiveAt: 1000,
        quantity: 1000,
        costMilli: 4_000_000,
        createdAt: 1000,
        updatedAt: 1000,
        syncState: "local",
      },
      {
        id: "o2",
        instrumentId: "sh510300",
        effectiveAt: 2000,
        quantity: 2000,
        costMilli: 8_000_000,
        createdAt: 2000,
        updatedAt: 2000,
        syncState: "local",
      },
    ];
    expect(latestOpeningByInstrument(openings).get("sh510300")?.id).toBe("o2");
  });
});
