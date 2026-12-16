import { describe, expect, it, vi } from "vitest";
import normalFixture from "./fixtures/eastmoney-normal.json";
import suspendedFixture from "./fixtures/eastmoney-suspended.json";
import missingFixture from "./fixtures/eastmoney-missing.json";
import type { Instrument } from "../domain/types";
import {
  buildEastmoneyUrl,
  fetchEastmoneyQuotes,
  fetchEastmoneyQuotesViaTransport,
  parseEastmoneyQuotes,
} from "./eastmoney";

function instrument(
  id: string,
  market: "sh" | "sz",
  code: string,
  secid: string,
  kind: Instrument["kind"] = "stock",
): Instrument {
  return {
    id,
    market,
    code,
    kind,
    name: code,
    pinyin: "",
    pinyinInitials: "",
    secid,
    priceDecimals: kind === "etf" ? 3 : 2,
  };
}

const instruments = [
  instrument("sh600519", "sh", "600519", "1.600519"),
  instrument("sz159915", "sz", "159915", "0.159915", "etf"),
  instrument("sh000001", "sh", "000001", "1.000001", "index"),
];

function jsonResponse(payload: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => payload,
  } as Response;
}

describe("parseEastmoneyQuotes", () => {
  it("parses normal quotes and keys them by market + code, not response order", () => {
    const quotes = parseEastmoneyQuotes(normalFixture);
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
    expect(maotai.quoteAt).toBe(1_760_000_000_000);
    expect(maotai.source).toBe("eastmoney");

    const etf = quotes.get("sz159915")!;
    expect(etf.lastMilli).toBe(4_067);
    expect(etf.changeMilli).toBe(49);
    expect(etf.changePpm).toBe(12_300);

    expect(quotes.get("sh000001")!.instrumentId).toBe("sh000001");
    expect(quotes.get("sz000001")!.instrumentId).toBe("sz000001");
  });

  it("leaves suspended and zero-price entries out instead of emitting 0", () => {
    const quotes = parseEastmoneyQuotes(suspendedFixture);
    expect(quotes.size).toBe(0);
  });

  it("omits entries missing a price while keeping valid ones", () => {
    const quotes = parseEastmoneyQuotes(missingFixture);
    expect([...quotes.keys()]).toEqual(["sh600519"]);
    expect(quotes.get("sh510300")).toBeUndefined();
  });

  it("rejects malformed payloads", () => {
    expect(() => parseEastmoneyQuotes(null)).toThrow(/格式异常/);
    expect(() => parseEastmoneyQuotes({ data: { diff: null } })).toThrow(/格式异常/);
  });
});

describe("buildEastmoneyUrl", () => {
  it("builds a single batch request with spec fields", () => {
    const url = buildEastmoneyUrl(instruments);
    expect(url.startsWith("https://push2.eastmoney.com/api/qt/ulist.np/get?")).toBe(true);
    expect(url).toContain("pn=1");
    expect(url).toContain("pz=100");
    expect(url).toContain("fltt=2");
    expect(url).toContain("invt=2");
    expect(url).toContain("fid=f3");
    expect(url).toContain("secids=1.600519,0.159915,1.000001");
    expect(url).toContain("fields=f2,f3,f4,f12,f13,f14,f15,f16,f17,f18,f124");
  });

  it("supports the alternate ulist path", () => {
    const url = buildEastmoneyUrl(instruments, "ulist");
    expect(url.startsWith("https://push2.eastmoney.com/api/qt/ulist/get?")).toBe(true);
  });
});

describe("fetchEastmoneyQuotes", () => {
  it("covers the whole list with one batch request", async () => {
    const fetchImpl = vi.fn(
      async (_url: string, _init?: RequestInit) => jsonResponse(normalFixture),
    );
    const quotes = await fetchEastmoneyQuotes(instruments, {
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const url = String(fetchImpl.mock.calls[0][0]);
    expect(url).toContain("secids=1.600519,0.159915,1.000001");
    expect(quotes.get("sh600519")!.lastMilli).toBe(1_542_000);
    expect(quotes.get("sz159915")!.lastMilli).toBe(4_067);
  });

  it("falls back to the alternate ulist path on failure", async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse(null, 500))
      .mockResolvedValueOnce(jsonResponse(normalFixture));
    const quotes = await fetchEastmoneyQuotes(instruments, {
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(String(fetchImpl.mock.calls[0][0])).toContain("ulist.np/get");
    expect(String(fetchImpl.mock.calls[1][0])).toContain("/api/qt/ulist/get");
    expect(quotes.has("sh600519")).toBe(true);
  });

  it("throws when both paths fail", async () => {
    const fetchImpl = vi.fn(async () => {
      throw new Error("network down");
    });
    await expect(
      fetchEastmoneyQuotes(instruments, {
        fetchImpl: fetchImpl as unknown as typeof fetch,
      }),
    ).rejects.toThrow(/行情/);
  });

  it("times out a hanging request", async () => {
    const fetchImpl = vi.fn(
      (_url: string, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            const error = new Error("aborted");
            error.name = "AbortError";
            reject(error);
          });
        }),
    );
    await expect(
      fetchEastmoneyQuotes(instruments, {
        fetchImpl: fetchImpl as unknown as typeof fetch,
        timeoutMs: 10,
      }),
    ).rejects.toThrow(/超时/);
  });
});

describe("fetchEastmoneyQuotesViaTransport", () => {
  it("requests UTF-8 JSON through the transport and falls back to the alternate path", async () => {
    const calls: Array<{ url: string; encoding: string }> = [];
    let attempt = 0;
    const transport = {
      getText: async (
        request: { url: string },
        encoding: "utf-8" | "gbk" | "gb18030",
      ) => {
        calls.push({ url: request.url, encoding });
        attempt += 1;
        if (attempt === 1) throw new Error("HTTP 500");
        return { status: 200, body: JSON.stringify(normalFixture) };
      },
    };
    const quotes = await fetchEastmoneyQuotesViaTransport(
      instruments,
      transport,
    );
    expect(calls).toHaveLength(2);
    expect(calls[0].url).toContain("ulist.np/get");
    expect(calls[1].url).toContain("/api/qt/ulist/get");
    expect(calls.every((call) => call.encoding === "utf-8")).toBe(true);
    expect(quotes.get("sh600519")!.lastMilli).toBe(1_542_000);
  });

  it("throws a source-labelled error when both paths fail", async () => {
    const transport = {
      getText: async () => {
        throw new Error("network down");
      },
    };
    await expect(
      fetchEastmoneyQuotesViaTransport(instruments, transport),
    ).rejects.toThrow(/东方财富行情请求失败：network down/);
  });
});
