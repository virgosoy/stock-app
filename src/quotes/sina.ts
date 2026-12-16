import type { Instrument } from "../domain/types";
import type { QuoteSnapshot } from "../domain/quotes";
import { CharsetUnsupportedError } from "./encoding";
import { computeChangePpm, toMilli } from "./parse";
import { beijingDateTimeToMs } from "./time";
import {
  DEFAULT_REQUEST_TIMEOUT_MS,
  type QuoteHttpTransport,
} from "./transport";

const SINA_CHUNK_SIZE = 200;
const SINA_BATCH_DELAY_MS = 200;

export const SINA_HEADERS: Record<string, string> = {
  Referer: "https://finance.sina.com.cn/",
  "User-Agent":
    "Mozilla/5.0 (iPhone; CPU iPhone OS 16_1_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.1 Mobile/15E148 Safari/604.1",
};

export function buildSinaUrl(instruments: Array<{ id: string }>): string {
  const ids = instruments.map((instrument) => instrument.id).join(",");
  return `https://hq.sinajs.cn/list=${ids}`;
}

export function parseSinaTime(date: string, time: string): number | null {
  const dateMatch = date.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const timeMatch = time.trim().match(/^(\d{2}):(\d{2}):(\d{2})$/);
  if (!dateMatch || !timeMatch) return null;
  return beijingDateTimeToMs(
    Number(dateMatch[1]),
    Number(dateMatch[2]),
    Number(dateMatch[3]),
    Number(timeMatch[1]),
    Number(timeMatch[2]),
    Number(timeMatch[3]),
  );
}

export function parseSinaQuotes(text: string): Map<string, QuoteSnapshot> {
  const quotes = new Map<string, QuoteSnapshot>();
  const pattern = /hq_str_([a-z]{2}\d{6})="([^"]*)"/gi;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text)) !== null) {
    const instrumentId = match[1].toLowerCase();
    const fields = match[2].split(",");
    if (fields.length < 4) continue;
    const status = fields[32]?.trim();
    if (status && status !== "00") continue;
    const lastMilli = toMilli(fields[3]);
    if (lastMilli === null || lastMilli <= 0) continue;

    const prevCloseMilli = toMilli(fields[2]);
    const changeMilli =
      prevCloseMilli !== null ? lastMilli - prevCloseMilli : null;
    const changePpm = computeChangePpm(changeMilli, prevCloseMilli);
    const quoteAt =
      fields.length >= 32 ? parseSinaTime(fields[30], fields[31]) : null;

    quotes.set(instrumentId, {
      instrumentId,
      lastMilli,
      prevCloseMilli,
      openMilli: toMilli(fields[1]),
      highMilli: toMilli(fields[4]),
      lowMilli: toMilli(fields[5]),
      changeMilli,
      changePpm,
      quoteAt,
      source: "sina",
    });
  }
  return quotes;
}

export async function fetchSinaQuotes(
  instruments: Instrument[],
  transport: QuoteHttpTransport,
  timeoutMs = DEFAULT_REQUEST_TIMEOUT_MS,
): Promise<Map<string, QuoteSnapshot>> {
  const unique = dedupeById(instruments);
  const quotes = new Map<string, QuoteSnapshot>();
  for (let start = 0; start < unique.length; start += SINA_CHUNK_SIZE) {
    const chunk = unique.slice(start, start + SINA_CHUNK_SIZE);
    if (chunk.length === 0) continue;
    if (start > 0) await sleep(SINA_BATCH_DELAY_MS);
    try {
      const response = await transport.getText(
        {
          url: buildSinaUrl(chunk),
          headers: SINA_HEADERS,
          timeoutMs,
        },
        "gb18030",
      );
      for (const [id, snapshot] of parseSinaQuotes(response.body)) {
        quotes.set(id, snapshot);
      }
    } catch (error) {
      if (error instanceof CharsetUnsupportedError) throw error;
      const detail = error instanceof Error ? error.message : "未知错误";
      throw new Error(`新浪行情请求失败：${detail}`);
    }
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
