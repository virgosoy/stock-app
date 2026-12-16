import { describe, expect, it, vi } from "vitest";
import type { Instrument } from "../domain/types";
import type { QuoteSnapshot, QuoteSource } from "../domain/quotes";
import { CharsetUnsupportedError } from "./encoding";
import type { SourceFetcher } from "./sources";
import type { QuoteHttpTransport } from "./transport";
import { QuoteService } from "./service";

const instrument: Instrument = {
  id: "sh600519",
  market: "sh",
  code: "600519",
  kind: "stock",
  name: "贵州茅台",
  pinyin: "",
  pinyinInitials: "",
  secid: "1.600519",
  priceDecimals: 2,
};

const transport: QuoteHttpTransport = {
  getText: async () => {
    throw new Error("unused");
  },
};

function quote(source: QuoteSource): Map<string, QuoteSnapshot> {
  return new Map([
    [
      "sh600519",
      {
        instrumentId: "sh600519",
        lastMilli: 1_542_000,
        prevCloseMilli: 1_504_400,
        openMilli: null,
        highMilli: null,
        lowMilli: null,
        changeMilli: 37_600,
        changePpm: 25_000,
        quoteAt: 1_760_000_000_000,
        source,
      },
    ],
  ]);
}

function failures(behaviors: Partial<Record<QuoteSource, () => Promise<Map<string, QuoteSnapshot>>>>) {
  const calls: QuoteSource[] = [];
  const fetchers: Partial<Record<QuoteSource, SourceFetcher>> = {};
  for (const source of ["eastmoney", "tencent", "sina"] as QuoteSource[]) {
    fetchers[source] = async () => {
      calls.push(source);
      const behavior = behaviors[source];
      if (behavior) return behavior();
      throw new Error(`${source} down`);
    };
  }
  return { calls, fetchers };
}

const noSleep = async () => {};

describe("QuoteService source selection", () => {
  it("uses eastmoney, tencent, sina in order when the shell bridge is present", () => {
    const service = new QuoteService({
      hasBridge: true,
      transport,
      sleep: noSleep,
    });
    expect(service.availableSources()).toEqual([
      "eastmoney",
      "tencent",
      "sina",
    ]);
    expect(service.legacyCharsetUnsupported).toBe(false);
  });

  it("uses eastmoney and tencent on desktop when GBK decoding is available", () => {
    const service = new QuoteService({
      hasBridge: false,
      transport,
      charsetSupport: { gbk: true, gb18030: true },
      sleep: noSleep,
    });
    expect(service.availableSources()).toEqual(["eastmoney", "tencent"]);
    expect(service.legacyCharsetUnsupported).toBe(false);
  });

  it("falls back to eastmoney only and explains when GBK cannot be decoded", () => {
    const service = new QuoteService({
      hasBridge: false,
      transport,
      charsetSupport: { gbk: false, gb18030: false },
      sleep: noSleep,
    });
    expect(service.availableSources()).toEqual(["eastmoney"]);
    expect(service.legacyCharsetUnsupported).toBe(true);
  });

  it("switches to the next source when an earlier source fails", async () => {
    const { calls, fetchers } = failures({
      tencent: async () => quote("tencent"),
    });
    const service = new QuoteService({
      hasBridge: true,
      transport,
      fetchers,
      sleep: noSleep,
    });
    const result = await service.refresh([instrument]);
    expect(result.ok).toBe(true);
    expect(result.source).toBe("tencent");
    expect(result.quotes.get("sh600519")?.source).toBe("tencent");
    expect(result.activeSource).toBe("tencent");
    expect(calls).toEqual(["eastmoney", "eastmoney", "tencent"]);
  });

  it("keeps missing items stale from the chosen source instead of mixing in another source", async () => {
    const calls: QuoteSource[] = [];
    const service = new QuoteService({
      hasBridge: true,
      transport,
      fetchers: {
        eastmoney: async () => {
          calls.push("eastmoney");
          return new Map(); // valid response with no entries for requested ids
        },
        tencent: async () => {
          calls.push("tencent");
          return quote("tencent");
        },
      },
      sleep: noSleep,
    });
    const result = await service.refresh([instrument]);
    expect(result.ok).toBe(true);
    expect(result.source).toBe("eastmoney");
    expect(result.quotes.size).toBe(0);
    expect(calls).toEqual(["eastmoney"]);
  });

  it("reports failure after all sources fail", async () => {
    const { calls, fetchers } = failures({});
    const service = new QuoteService({
      hasBridge: true,
      transport,
      fetchers,
      sleep: noSleep,
    });
    const result = await service.refresh([instrument]);
    expect(result.ok).toBe(false);
    expect(result.error).toContain("eastmoney down");
    expect(result.error).toContain("sina down");
    expect(calls).toHaveLength(6);
  });

  it("disables legacy sources permanently when the shell cannot decode GBK/GB18030", async () => {
    let eastFails = true;
    const { calls, fetchers } = failures({
      eastmoney: async () => {
        if (eastFails) throw new Error("east down");
        return quote("eastmoney");
      },
      tencent: async () => {
        throw new CharsetUnsupportedError("cannot decode GBK");
      },
    });
    const service = new QuoteService({
      hasBridge: true,
      transport,
      fetchers,
      sleep: noSleep,
    });
    const first = await service.refresh([instrument]);
    expect(first.ok).toBe(false);
    expect(first.charsetUnsupported).toBe(true);
    expect(service.legacyCharsetUnsupported).toBe(true);
    expect(service.availableSources()).toEqual(["eastmoney"]);
    expect(calls).toEqual(["eastmoney", "eastmoney", "tencent"]);

    calls.length = 0;
    eastFails = false;
    const second = await service.refresh([instrument]);
    expect(second.ok).toBe(true);
    expect(second.source).toBe("eastmoney");
    expect(calls).toEqual(["eastmoney"]);
  });

  it("does not call the transport when there are no instruments", async () => {
    const getText = vi.fn();
    const service = new QuoteService({
      hasBridge: true,
      transport: { getText },
      sleep: noSleep,
    });
    const result = await service.refresh([]);
    expect(result.ok).toBe(false);
    expect(getText).not.toHaveBeenCalled();
  });
});
