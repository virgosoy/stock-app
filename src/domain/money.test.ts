import { describe, expect, it } from "vitest";
import {
  formatMilli,
  formatRatePercent,
  formatUnitCost,
  parsePriceToMilli,
  parseRateToPpm,
  parseYuan2ToMilli,
  roundDiv,
} from "./money";

describe("money", () => {
  it("rounds half up for positive and negative integers", () => {
    expect(roundDiv(5, 2)).toBe(3);
    expect(roundDiv(-5, 2)).toBe(-3);
    expect(roundDiv(4067, 1000)).toBe(4);
    expect(roundDiv(153868000 * 250, 10000000)).toBe(3847);
  });

  it("parses prices at the instrument precision", () => {
    expect(parsePriceToMilli("1538.68", 2)).toBe(1_538_680);
    expect(parsePriceToMilli("4.067", 3)).toBe(4_067);
    expect(parsePriceToMilli("10", 2)).toBe(10_000);
    expect(() => parsePriceToMilli("10.123", 2)).toThrow(/最多 2 位小数/);
    expect(() => parsePriceToMilli("4.0678", 3)).toThrow(/最多 3 位小数/);
  });

  it("parses yuan amounts with two decimals", () => {
    expect(parseYuan2ToMilli("4072.00")).toBe(4_072_000);
    expect(parseYuan2ToMilli(5)).toBe(5_000);
    expect(() => parseYuan2ToMilli("1.234")).toThrow(/最多 2 位小数/);
  });

  it("formats milli at 2 and 3 decimals", () => {
    expect(formatMilli(1_538_680, 2)).toBe("1538.68");
    expect(formatMilli(4_067, 3)).toBe("4.067");
    expect(formatMilli(4_067, 2)).toBe("4.07");
    expect(formatMilli(4_064, 2)).toBe("4.06");
    expect(formatMilli(4_065, 2)).toBe("4.07");
    expect(formatMilli(4_072_000, 2)).toBe("4072.00");
  });

  it("computes unit cost without storing it", () => {
    expect(formatUnitCost(4_072_000, 1000)).toBe("4.072");
    expect(formatUnitCost(4_072_000, 3)).toBe("1357.333");
    expect(formatUnitCost(0, 0)).toBe("—");
  });

  it("converts ppm to percent strings and back", () => {
    expect(formatRatePercent(250)).toBe("0.025%");
    expect(formatRatePercent(500)).toBe("0.05%");
    expect(formatRatePercent(1)).toBe("0.0001%");
    expect(parseRateToPpm("0.025%")).toBe(250);
    expect(parseRateToPpm("0.05%")).toBe(500);
    expect(parseRateToPpm("0.00025")).toBe(250);
    expect(parseRateToPpm("250ppm")).toBe(250);
    expect(parseRateToPpm(0.00025)).toBe(250);
  });
});
