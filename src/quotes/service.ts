import type { Instrument } from "../domain/types";
import type { QuoteSnapshot, QuoteSource } from "../domain/quotes";
import { getNativeBridge } from "../app/ui/bridge";
import {
  detectLegacyCharsetSupport,
  type LegacyCharsetSupport,
} from "./encoding";
import { QuoteFailover } from "./failover";
import { SOURCE_FETCHERS, type SourceFetcher } from "./sources";
import {
  createBridgeTransport,
  createFetchTransport,
  type QuoteHttpTransport,
} from "./transport";

export interface QuoteServiceOptions {
  hasBridge: boolean;
  transport: QuoteHttpTransport;
  charsetSupport?: LegacyCharsetSupport;
  fetchers?: Partial<Record<QuoteSource, SourceFetcher>>;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  timeoutMs?: number;
}

export interface QuoteRefreshResult {
  ok: boolean;
  source: QuoteSource | null;
  quotes: Map<string, QuoteSnapshot>;
  error: string;
  charsetUnsupported: boolean;
  activeSource: QuoteSource | null;
  legacyCharsetUnsupported: boolean;
}

export class QuoteService {
  legacyCharsetUnsupported = false;
  private readonly failover: QuoteFailover;
  private readonly transport: QuoteHttpTransport;
  private readonly fetchers: Record<QuoteSource, SourceFetcher>;
  private readonly timeoutMs: number | undefined;

  constructor(options: QuoteServiceOptions) {
    const support =
      options.charsetSupport ?? detectLegacyCharsetSupport();
    const sources: QuoteSource[] = ["eastmoney"];
    if (options.hasBridge) {
      // Shell http_request decodes by Content-Type charset; if it turns out
      // unable to decode GBK/GB18030 we detect CharsetUnsupportedError at
      // runtime and fall back to eastmoney only.
      sources.push("tencent", "sina");
    } else if (support.gbk) {
      sources.push("tencent");
    } else {
      this.legacyCharsetUnsupported = true;
    }
    this.transport = options.transport;
    this.timeoutMs = options.timeoutMs;
    this.fetchers = { ...SOURCE_FETCHERS, ...options.fetchers };
    this.failover = new QuoteFailover({
      sources,
      now: options.now,
      sleep: options.sleep,
    });
  }

  get activeSource(): QuoteSource | null {
    return this.failover.activeSource;
  }

  availableSources(): QuoteSource[] {
    return this.failover.getSources();
  }

  async refresh(instruments: Instrument[]): Promise<QuoteRefreshResult> {
    if (instruments.length === 0) {
      return {
        ok: false,
        source: null,
        quotes: new Map(),
        error: "",
        charsetUnsupported: false,
        activeSource: this.activeSource,
        legacyCharsetUnsupported: this.legacyCharsetUnsupported,
      };
    }
    const result = await this.failover.runRound((source) => {
      const fetcher = this.fetchers[source];
      return fetcher(instruments, this.transport, this.timeoutMs);
    });
    if (result.charsetUnsupported) {
      this.legacyCharsetUnsupported = true;
      this.failover.setSources(["eastmoney"]);
    }
    return {
      ...result,
      activeSource: this.activeSource,
      legacyCharsetUnsupported: this.legacyCharsetUnsupported,
    };
  }
}

export function createDefaultQuoteService(): QuoteService {
  const bridge = getNativeBridge();
  return new QuoteService({
    hasBridge: bridge !== null,
    transport: bridge ? createBridgeTransport(bridge) : createFetchTransport(),
  });
}
