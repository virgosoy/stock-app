import { describe, expect, it } from "vitest";
import { computeFees } from "./fees";
import type { FeeParams } from "./types";

const params: FeeParams = {
  minCommissionCent: 500,
  commissionPpm: 250,
  stampDutyPpm: 500,
};

describe("fees", () => {
  it("computes ETF buy with minimum commission", () => {
    const result = computeFees("buy", 4_067, 1000, params);
    expect(result.amountMilli).toBe(4_067_000);
    expect(result.commissionCent).toBe(500);
    expect(result.stampDutyCent).toBe(0);
    expect(result.feeMilli).toBe(5_000);
    expect(result.netMilli).toBe(4_072_000);
  });

  it("computes ETF sell with stamp duty", () => {
    const result = computeFees("sell", 4_067, 1000, params);
    expect(result.commissionCent).toBe(500);
    expect(result.stampDutyCent).toBe(203);
    expect(result.feeMilli).toBe(7_030);
    expect(result.netMilli).toBe(4_059_970);
  });

  it("computes stock buy with percentage commission", () => {
    const result = computeFees("buy", 1_538_680, 100, params);
    expect(result.amountMilli).toBe(153_868_000);
    expect(result.commissionCent).toBe(3_847);
    expect(result.feeMilli).toBe(38_470);
    expect(result.netMilli).toBe(153_906_470);
  });
});
