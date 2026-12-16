import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import type { Instrument } from "../domain/types";
import { decodeBytes } from "./encoding";
import {
  SINA_HEADERS,
  buildSinaUrl,
  fetchSinaQuotes,
  parseSinaQuotes,
  parseSinaTime,
} from "./sina";
import type { QuoteHttpTransport } from "./transport";

function fixture(name: string): string {
  const bytes = readFileSync(new URL(`./fixtures/${name}`, import.meta.url));
  return decodeBytes(new Uint8Array(bytes), "gb18030");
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

describe("parseSinaQuotes", () => {
  it("parses GB18030 fixture with Chinese names, timestamps and fields", () => {
    const text = fixture("sina-normal.gb18030");
    expect(text).toContain("贵州茅台");
    expect(text).toContain("上证指数");

    const quotes = parseSinaQuotes(text);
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
    expect(maotai.changePpm).toBe(24_993);
    expect(maotai.quoteAt).toBe(QUOTE_AT);
    expect(maotai.source).toBe("sina");

    const etf = quotes.get("sz159915")!;
    expect(etf.lastMilli).toBe(4_067);
    expect(etf.changeMilli).toBe(49);
    expect(etf.changePpm).toBe(12_195);

    const index = quotes.get("sh000001")!;
    expect(index.lastMilli).toBe(3_629_098);
    expect(index.changeMilli).toBe(19_078);
    expect(index.changePpm).toBe(5_285);
  });

  it("skips suspended entries identified by status code", () => {
    const quotes = parseSinaQuotes(fixture("sina-suspended.gb18030"));
    expect(quotes.has("sz000002")).toBe(false);
    expect(quotes.has("sh600519")).toBe(true);
  });

  it("skips zero-price entries and tolerates invalid timestamps", () => {
    const badTimeFields = [
      "平安银行",
      "11.28",
      "11.30",
      "11.20",
      "11.35",
      "11.18",
      ...Array(24).fill("0"),
      "bad",
      "bad",
      "00",
    ];
    const quotes = parseSinaQuotes(
      `var hq_str_sh600519="贵州茅台,0.000,0.000,0.000,0.000,0.000";\nvar hq_str_sz000001="${badTimeFields.join(",")}";`,
    );
    expect(quotes.has("sh600519")).toBe(false);
    expect(quotes.get("sz000001")?.quoteAt).toBeNull();
    expect(parseSinaTime("2026-12-14", "10:30:00")).toBe(QUOTE_AT);
    expect(parseSinaTime("bad", "10:30:00")).toBeNull();
  });
});

describe("buildSinaUrl", () => {
  it("requests a single batch with the list parameter", () => {
    expect(buildSinaUrl([{ id: "sh600519" }, { id: "sz000001" }])).toBe(
      "https://hq.sinajs.cn/list=sh600519,sz000001",
    );
  });
});

describe("fetchSinaQuotes", () => {
  it("sends Referer and UA and requests GB18030 text", async () => {
    const getText = vi.fn(async () => ({
      status: 200,
      body: fixture("sina-normal.gb18030"),
    }));
    const transport: QuoteHttpTransport = { getText };
    const quotes = await fetchSinaQuotes(
      [instrument("sh600519"), instrument("sz000001")],
      transport,
    );
    expect(getText).toHaveBeenCalledWith(
      {
        url: "https://hq.sinajs.cn/list=sh600519,sz000001",
        headers: SINA_HEADERS,
        timeoutMs: 4000,
      },
      "gb18030",
    );
    expect(quotes.size).toBe(4);
  });

  it("wraps request failures with the source name", async () => {
    const transport: QuoteHttpTransport = {
      getText: async () => {
        throw new Error("HTTP 403");
      },
    };
    await expect(
      fetchSinaQuotes([instrument("sh600519")], transport),
    ).rejects.toThrow(/新浪行情请求失败：HTTP 403/);
  });
});
