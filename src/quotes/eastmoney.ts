import type { Instrument } from "../domain/types";
import type { QuoteSnapshot } from "../domain/quotes";
import { parseNumber, toMilli, toPpmFromPercent } from "./parse";
import type { QuoteHttpTransport } from "./transport";

export const QUOTE_TIMEOUT_MS = 4000;
const CHUNK_SIZE = 100;
const BATCH_DELAY_MS = 200;
export const EASTMONEY_FIELDS =
  "f2,f3,f4,f12,f13,f14,f15,f16,f17,f18,f124";

export type EastmoneyPath = "ulist.np" | "ulist";

export interface FetchEastmoneyOptions {
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

function parseMarket(value: unknown): "sh" | "sz" | null {
  const market = parseNumber(value);
  if (market === 1) return "sh";
  if (market === 0) return "sz";
  return null;
}

export function parseEastmoneyQuotes(payload: unknown): Map<string, QuoteSnapshot> {
  if (typeof payload !== "object" || payload === null) {
    throw new Error("东方财富行情响应格式异常");
  }
  const data = (payload as { data?: unknown }).data;
  if (typeof data !== "object" || data === null) {
    throw new Error("东方财富行情响应格式异常");
  }
  const diff = (data as { diff?: unknown }).diff;
  if (!Array.isArray(diff)) {
    throw new Error("东方财富行情响应格式异常");
  }

  const quotes = new Map<string, QuoteSnapshot>();
  for (const raw of diff) {
    if (typeof raw !== "object" || raw === null) continue;
    const row = raw as Record<string, unknown>;
    const code = typeof row.f12 === "string" ? row.f12.trim() : "";
    if (!/^\d{6}$/.test(code)) continue;
    const market = parseMarket(row.f13);
    if (!market) continue;

    const lastMilli = toMilli(row.f2);
    if (lastMilli === null || lastMilli <= 0) continue;

    const prevCloseMilli = toMilli(row.f18);
    let changeMilli = toMilli(row.f4);
    if (changeMilli === null && prevCloseMilli !== null) {
      changeMilli = lastMilli - prevCloseMilli;
    }
    let changePpm = toPpmFromPercent(row.f3);
    if (changePpm === null && changeMilli !== null && prevCloseMilli && prevCloseMilli > 0) {
      changePpm = Math.round((changeMilli / prevCloseMilli) * 1_000_000);
    }

    const quoteSeconds = parseNumber(row.f124);
    const instrumentId = `${market}${code}`;
    quotes.set(instrumentId, {
      instrumentId,
      lastMilli,
      prevCloseMilli,
      openMilli: toMilli(row.f17),
      highMilli: toMilli(row.f15),
      lowMilli: toMilli(row.f16),
      changeMilli,
      changePpm,
      quoteAt:
        quoteSeconds !== null && quoteSeconds > 0
          ? Math.round(quoteSeconds * 1000)
          : null,
      source: "eastmoney",
    });
  }
  return quotes;
}

export function buildEastmoneyUrl(
  instruments: Array<{ secid: string }>,
  path: EastmoneyPath = "ulist.np",
): string {
  const host = "https://push2.eastmoney.com/api/qt";
  const endpoint = path === "ulist.np" ? "ulist.np/get" : "ulist/get";
  const secids = instruments.map((instrument) => instrument.secid).join(",");
  return (
    `${host}/${endpoint}?pn=1&pz=100&po=1&np=1&fltt=2&invt=2&fid=f3` +
    `&secids=${secids}&fields=${EASTMONEY_FIELDS}`
  );
}

export async function fetchEastmoneyQuotes(
  instruments: Instrument[],
  options: FetchEastmoneyOptions = {},
): Promise<Map<string, QuoteSnapshot>> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? QUOTE_TIMEOUT_MS;
  return fetchByChunks(instruments, (chunk) =>
    fetchChunk(chunk, fetchImpl, timeoutMs),
  );
}

export async function fetchEastmoneyQuotesViaTransport(
  instruments: Instrument[],
  transport: QuoteHttpTransport,
  timeoutMs = QUOTE_TIMEOUT_MS,
): Promise<Map<string, QuoteSnapshot>> {
  return fetchByChunks(instruments, async (chunk) => {
    let lastError: unknown;
    const paths: EastmoneyPath[] = ["ulist.np", "ulist"];
    for (const path of paths) {
      try {
        const response = await transport.getText(
          { url: buildEastmoneyUrl(chunk, path), timeoutMs },
          "utf-8",
        );
        let payload: unknown;
        try {
          payload = JSON.parse(response.body);
        } catch {
          throw new Error("响应不是有效 JSON");
        }
        return parseEastmoneyQuotes(payload);
      } catch (error) {
        lastError = error;
      }
    }
    const detail = lastError instanceof Error ? lastError.message : "未知错误";
    throw new Error(`东方财富行情请求失败：${detail}`);
  });
}

async function fetchByChunks(
  instruments: Instrument[],
  fetchChunkFn: (chunk: Instrument[]) => Promise<Map<string, QuoteSnapshot>>,
): Promise<Map<string, QuoteSnapshot>> {
  const unique = dedupeById(instruments);
  const quotes = new Map<string, QuoteSnapshot>();
  for (let start = 0; start < unique.length; start += CHUNK_SIZE) {
    const chunk = unique.slice(start, start + CHUNK_SIZE);
    if (chunk.length === 0) continue;
    if (start > 0) await sleep(BATCH_DELAY_MS);
    const parsed = await fetchChunkFn(chunk);
    for (const [id, snapshot] of parsed) quotes.set(id, snapshot);
  }
  return quotes;
}

function dedupeById(instruments: Instrument[]): Instrument[] {
  const seen = new Set<string>();
  const unique: Instrument[] = [];
  for (const instrument of instruments) {
    if (seen.has(instrument.id)) continue;
    seen.add(instrument.id);
    unique.push(instrument);
  }
  return unique;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchChunk(
  instruments: Instrument[],
  fetchImpl: typeof fetch,
  timeoutMs: number,
): Promise<Map<string, QuoteSnapshot>> {
  let lastError: unknown;
  const paths: EastmoneyPath[] = ["ulist.np", "ulist"];
  for (const path of paths) {
    const url = buildEastmoneyUrl(instruments, path);
    try {
      const payload = await fetchJsonWithTimeout(url, fetchImpl, timeoutMs);
      return parseEastmoneyQuotes(payload);
    } catch (error) {
      lastError = error;
    }
  }
  const detail =
    lastError instanceof Error ? lastError.message : "未知错误";
  throw new Error(`东方财富行情请求失败：${detail}`);
}

async function fetchJsonWithTimeout(
  url: string,
  fetchImpl: typeof fetch,
  timeoutMs: number,
): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(url, { signal: controller.signal });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    return await response.json();
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") {
      throw new Error("行情请求超时");
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}
