import { describe, expect, it } from "vitest";
import { summarizePositions, valuePosition } from "./portfolio";
import type { QuoteSnapshot } from "./quotes";

function quote(
  instrumentId: string,
  lastMilli: number | null,
  overrides: Partial<QuoteSnapshot> = {},
): QuoteSnapshot {
  return {
    instrumentId,
    lastMilli,
    prevCloseMilli: 4_018,
    openMilli: 4_020,
    highMilli: 4_080,
    lowMilli: 4_000,
    changeMilli: 49,
    changePpm: 12_300,
    quoteAt: 1_760_000_000_000,
    source: "eastmoney",
    ...overrides,
  };
}

const position = {
  instrumentId: "sh510300",
  quantity: 1000,
  costMilli: 4_072_000,
};

describe("valuePosition", () => {
  it("computes market value and floating pnl from the latest price", () => {
    const result = valuePosition(position, quote("sh510300", 4_067));
    expect(result.marketValueMilli).toBe(4_067_000);
    expect(result.floatingPnlMilli).toBe(-5_000);
  });

  it("reports positive floating pnl when price is above cost", () => {
    const result = valuePosition(position, quote("sh510300", 4_200));
    expect(result.marketValueMilli).toBe(4_200_000);
    expect(result.floatingPnlMilli).toBe(128_000);
  });

  it("shows dashes (nulls) when the instrument has no usable quote", () => {
    expect(valuePosition(position, undefined)).toEqual({
      marketValueMilli: null,
      floatingPnlMilli: null,
    });
    expect(valuePosition(position, quote("sh510300", null))).toEqual({
      marketValueMilli: null,
      floatingPnlMilli: null,
    });
    expect(valuePosition(position, quote("sh510300", 0))).toEqual({
      marketValueMilli: null,
      floatingPnlMilli: null,
    });
  });
});

describe("summarizePositions", () => {
  const positions = [
    position,
    {
      instrumentId: "sz159915",
      quantity: 2000,
      costMilli: 8_000_000,
    },
    {
      instrumentId: "sh600519",
      quantity: 100,
      costMilli: 150_000_000,
    },
  ];

  it("sums only positions that have quotes and counts missing ones", () => {
    const quotes = new Map<string, QuoteSnapshot>([
      ["sh510300", quote("sh510300", 4_067)],
      ["sz159915", quote("sz159915", 4_100)],
    ]);
    const summary = summarizePositions(positions, quotes);
    expect(summary.totalMarketValueMilli).toBe(4_067_000 + 8_200_000);
    expect(summary.totalFloatingPnlMilli).toBe(-5_000 + 200_000);
    expect(summary.missingQuoteCount).toBe(1);
  });

  it("returns null totals when no position has a quote", () => {
    const summary = summarizePositions(positions, new Map());
    expect(summary.totalMarketValueMilli).toBeNull();
    expect(summary.totalFloatingPnlMilli).toBeNull();
    expect(summary.missingQuoteCount).toBe(3);
  });

  it("ignores closed positions with zero quantity", () => {
    const summary = summarizePositions(
      [
        ...positions,
        {
          instrumentId: "sh600000",
          quantity: 0,
          costMilli: 0,
        },
      ],
      new Map([["sh510300", quote("sh510300", 4_067)]]),
    );
    expect(summary.missingQuoteCount).toBe(2);
    expect(summary.totalMarketValueMilli).toBe(4_067_000);
  });

  it("returns null totals and no missing count when there are no positions", () => {
    const summary = summarizePositions([], new Map());
    expect(summary).toEqual({
      totalMarketValueMilli: null,
      totalFloatingPnlMilli: null,
      missingQuoteCount: 0,
    });
  });
});
