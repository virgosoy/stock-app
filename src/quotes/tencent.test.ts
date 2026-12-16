import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import type { Instrument } from "../domain/types";
import { decodeBytes } from "./encoding";
import {
  buildTencentUrl,
  fetchTencentQuotes,
  parseTencentQuotes,
  parseTencentTime,
} from "./tencent";
import type { QuoteHttpTransport } from "./transport";

function fixture(name: string): string {
  const bytes = readFileSync(new URL(`./fixtures/${name}`, import.meta.url));
  return decodeBytes(new Uint8Array(bytes), "gbk");
}

function instrument(id: string): Instrument {
  return {
    id,
    market: id.startsWith("sh") ? "sh" : "sz",
    code: id.slice(2),
    kind: "stock",
    name: id,
    pinyin: "",
    pinyinInitials: "",
    secid: `${id.startsWith("sh") ? 1 : 0}.${id.slice(2)}`,
    priceDecimals: 2,
  };
}

const QUOTE_AT = Date.UTC(2026, 11, 14, 2, 30, 0);

describe("parseTencentQuotes", () => {
  it("parses GBK fixture with Chinese names, timestamps and precision", () => {
    const text = fixture("tencent-normal.gbk");
    expect(text).toContain("贵州茅台");
    expect(text).toContain("创业板ETF");

    const quotes = parseTencentQuotes(text);
    expect([...quotes.keys()].sort()).toEqual([
      "sh000001",
      "sh600519",
      "sz000001",
      "sz159915",
    ]);

    const maotai = quotes.get("sh600519")!;
    expect(maotai.instrumentId).toBe("sh600519");
    expect(maotai.lastMilli).toBe(1_542_000);
    expect(maotai.prevCloseMilli).toBe(1_504_400);
    expect(maotai.openMilli).toBe(1_510_000);
    expect(maotai.highMilli).toBe(1_548_000);
    expect(maotai.lowMilli).toBe(1_530_000);
    expect(maotai.changeMilli).toBe(37_600);
    expect(maotai.changePpm).toBe(25_000);
    expect(maotai.quoteAt).toBe(QUOTE_AT);
    expect(maotai.source).toBe("tencent");

    const etf = quotes.get("sz159915")!;
    expect(etf.lastMilli).toBe(4_067);
    expect(etf.changeMilli).toBe(49);
    expect(etf.changePpm).toBe(12_300);

    const bank = quotes.get("sz000001")!;
    expect(bank.lastMilli).toBe(11_200);
    expect(bank.changeMilli).toBe(-100);
    expect(bank.changePpm).toBe(-8_800);
  });

  it("skips suspended entries with zero price instead of emitting zero quotes", () => {
    const quotes = parseTencentQuotes(fixture("tencent-suspended.gbk"));
    expect(quotes.has("sz000002")).toBe(false);
    expect(quotes.has("sh600519")).toBe(true);
  });

  it("ignores malformed lines and invalid timestamps", () => {
    const quotes = parseTencentQuotes(
      'v_sh600519="1~贵州茅台~600519~~~~~~~";\nnot a quote\nv_bad="x~y";',
    );
    expect(quotes.size).toBe(0);
    expect(parseTencentTime("20261314103000")).toBeNull();
    expect(parseTencentTime("bad")).toBeNull();
  });
});

describe("buildTencentUrl", () => {
  it("requests a single batch for the instrument list", () => {
    expect(buildTencentUrl([{ id: "sh600519" }, { id: "sz000001" }])).toBe(
      "https://qt.gtimg.cn/q=sh600519,sz000001",
    );
  });
});

describe("fetchTencentQuotes", () => {
  it("requests GBK text from the configured transport", async () => {
    const getText = vi.fn(async () => ({
      status: 200,
      body: fixture("tencent-normal.gbk"),
    }));
    const transport: QuoteHttpTransport = { getText };
    const quotes = await fetchTencentQuotes(
      [instrument("sh600519"), instrument("sz000001")],
      transport,
    );
    expect(getText).toHaveBeenCalledWith(
      {
        url: "https://qt.gtimg.cn/q=sh600519,sz000001",
        timeoutMs: 4000,
      },
      "gbk",
    );
    expect(quotes.size).toBe(4);
  });

  it("wraps request failures with the source name", async () => {
    const transport: QuoteHttpTransport = {
      getText: async () => {
        throw new Error("network down");
      },
    };
    await expect(
      fetchTencentQuotes([instrument("sh600519")], transport),
    ).rejects.toThrow(/腾讯行情请求失败：network down/);
  });
});
