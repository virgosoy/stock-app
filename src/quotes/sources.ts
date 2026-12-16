import type { Instrument } from "../domain/types";
import type { QuoteSnapshot, QuoteSource } from "../domain/quotes";
import { fetchEastmoneyQuotesViaTransport } from "./eastmoney";
import { fetchSinaQuotes } from "./sina";
import { fetchTencentQuotes } from "./tencent";
import type { QuoteHttpTransport } from "./transport";

export type SourceFetcher = (
  instruments: Instrument[],
  transport: QuoteHttpTransport,
  timeoutMs?: number,
) => Promise<Map<string, QuoteSnapshot>>;

export const SOURCE_FETCHERS: Record<QuoteSource, SourceFetcher> = {
  eastmoney: fetchEastmoneyQuotesViaTransport,
  tencent: fetchTencentQuotes,
  sina: fetchSinaQuotes,
};
