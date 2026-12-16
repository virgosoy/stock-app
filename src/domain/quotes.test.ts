import { describe, expect, it } from "vitest";
import {
  formatQuoteChange,
  formatQuoteChangePercent,
  formatQuotePriceValue,
  formatQuotePrice,
  mergeQuoteSnapshots,
  quoteChangeTone,
  type QuoteSnapshot,
} from "./quotes";

function snapshot(
  instrumentId: string,
  overrides: Partial<QuoteSnapshot> = {},
): QuoteSnapshot {
  return {
    instrumentId,
    lastMilli: 1_542_000,
    prevCloseMilli: 1_504_400,
    openMilli: null,
    highMilli: null,
    lowMilli: null,
    changeMilli: 37_600,
    changePpm: 25_000,
    quoteAt: 1_760_000_000_000,
    source: "eastmoney",
    ...overrides,
  };
}

describe("mergeQuoteSnapshots", () => {
  it("updates present quotes and marks missing requested instruments stale", () => {
    const previous = new Map<string, QuoteSnapshot>([
      ["sh600519", snapshot("sh600519", { lastMilli: 100 })],
      ["sh510300", snapshot("sh510300", { lastMilli: 4_050 })],
    ]);
    const incoming = new Map<string, QuoteSnapshot>([
      ["sh600519", snapshot("sh600519")],
    ]);
    const merged = mergeQuoteSnapshots(
      previous,
      ["sh600519", "sh510300", "sz000001"],
      incoming,
    );
    expect(merged.get("sh600519")!.lastMilli).toBe(1_542_000);
    expect(merged.get("sh600519")!.stale).toBe(false);
    expect(merged.get("sh510300")!.lastMilli).toBe(4_050);
    expect(merged.get("sh510300")!.stale).toBe(true);
    expect(merged.has("sz000001")).toBe(false);
  });

  it("marks suspended previous quotes stale without inventing zero quotes", () => {
    const previous = new Map<string, QuoteSnapshot>([
      ["sh600519", snapshot("sh600519")],
    ]);
    const merged = mergeQuoteSnapshots(
      previous,
      ["sh600519", "sh510300"],
      new Map(),
    );
    expect(merged.get("sh600519")!.stale).toBe(true);
    expect(merged.get("sh600519")!.lastMilli).toBe(1_542_000);
    expect(merged.has("sh510300")).toBe(false);
  });

  it("keeps snapshots for instruments that were not requested", () => {
    const previous = new Map<string, QuoteSnapshot>([
      ["sh600519", snapshot("sh600519")],
    ]);
    const incoming = new Map<string, QuoteSnapshot>([
      ["sz000001", snapshot("sz000001")],
    ]);
    const merged = mergeQuoteSnapshots(previous, ["sz000001"], incoming);
    expect(merged.has("sh600519")).toBe(true);
    expect(merged.has("sz000001")).toBe(true);
  });
});

describe("quote formatting", () => {
  const maotai = snapshot("sh600519");
  const etf = snapshot("sz159915", {
    lastMilli: 4_067,
    changeMilli: 49,
    changePpm: 12_300,
  });
  const index = snapshot("sh000001", {
    lastMilli: 3_629_100,
    changeMilli: -16_400,
    changePpm: -4_500,
  });

  it("formats prices at instrument precision", () => {
    expect(formatQuotePrice(maotai, 2)).toBe("1542.00");
    expect(formatQuotePrice(etf, 3)).toBe("4.067");
    expect(formatQuotePrice(index, 2)).toBe("3629.10");
  });

  it("shows a dash instead of zero when there is no usable quote", () => {
    expect(formatQuotePrice(undefined, 2)).toBe("—");
    expect(formatQuotePrice({ ...maotai, lastMilli: null }, 2)).toBe("—");
    expect(formatQuotePrice({ ...maotai, lastMilli: 0 }, 2)).toBe("—");
  });

  it("formats open/high/low/prevClose fields at instrument precision", () => {
    expect(formatQuotePriceValue(1_510_000, 2)).toBe("1510.00");
    expect(formatQuotePriceValue(1_548_000, 2)).toBe("1548.00");
    expect(formatQuotePriceValue(1_530_000, 2)).toBe("1530.00");
    expect(formatQuotePriceValue(1_504_400, 2)).toBe("1504.40");
    expect(formatQuotePriceValue(4_080, 3)).toBe("4.080");
  });

  it("shows a dash for missing or non-positive quote fields", () => {
    expect(formatQuotePriceValue(null, 2)).toBe("—");
    expect(formatQuotePriceValue(undefined, 2)).toBe("—");
    expect(formatQuotePriceValue(0, 2)).toBe("—");
  });

  it("formats signed change at instrument precision", () => {
    expect(formatQuoteChange(37_600, 2)).toBe("+37.60");
    expect(formatQuoteChange(-90, 2)).toBe("-0.09");
    expect(formatQuoteChange(49, 3)).toBe("+0.049");
    expect(formatQuoteChange(0, 2)).toBe("0.00");
    expect(formatQuoteChange(null, 2)).toBe("—");
  });

  it("formats percent change with two decimals and sign", () => {
    expect(formatQuoteChangePercent(25_000)).toBe("+2.50%");
    expect(formatQuoteChangePercent(-4_500)).toBe("-0.45%");
    expect(formatQuoteChangePercent(12_350)).toBe("+1.24%");
    expect(formatQuoteChangePercent(0)).toBe("0.00%");
    expect(formatQuoteChangePercent(null)).toBe("—");
  });

  it("maps change sign to red-up / green-down tone", () => {
    expect(quoteChangeTone(1)).toBe("up");
    expect(quoteChangeTone(-1)).toBe("down");
    expect(quoteChangeTone(0)).toBe("");
    expect(quoteChangeTone(null)).toBe("");
  });
});
