import { describe, expect, it } from "vitest";
import { priceDecimalsFor, searchInstruments } from "./instruments";
import type { Instrument } from "./types";

const instruments: Instrument[] = [
  {
    id: "sh000001",
    market: "sh",
    code: "000001",
    kind: "index",
    name: "上证指数",
    pinyin: "shangzhengzhishu",
    pinyinInitials: "szzs",
    secid: "1.000001",
    priceDecimals: 2,
  },
  {
    id: "sz000001",
    market: "sz",
    code: "000001",
    kind: "stock",
    name: "平安银行",
    pinyin: "pinganyinhang",
    pinyinInitials: "payh",
    secid: "0.000001",
    priceDecimals: 2,
  },
  {
    id: "sh510300",
    market: "sh",
    code: "510300",
    kind: "etf",
    name: "沪深300ETF",
    pinyin: "hushen300etf",
    pinyinInitials: "hs300etf",
    secid: "1.510300",
    priceDecimals: 3,
  },
];

describe("instruments", () => {
  it("returns both instruments for an ambiguous code", () => {
    const results = searchInstruments(instruments, "000001");
    expect(results).toHaveLength(2);
    expect(results.map((item) => item.id).sort()).toEqual(["sh000001", "sz000001"]);
  });

  it("searches by pinyin and initials", () => {
    expect(searchInstruments(instruments, "payh")[0]?.id).toBe("sz000001");
    expect(searchInstruments(instruments, "hs")[0]?.id).toBe("sh510300");
  });

  it("maps kind to price decimals", () => {
    expect(priceDecimalsFor("stock")).toBe(2);
    expect(priceDecimalsFor("etf")).toBe(3);
    expect(priceDecimalsFor("index")).toBe(2);
  });
});
