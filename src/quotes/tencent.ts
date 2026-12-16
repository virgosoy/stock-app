import type { Instrument } from "../domain/types";
import type { QuoteSnapshot } from "../domain/quotes";
import { CharsetUnsupportedError } from "./encoding";
import { computeChangePpm, toMilli, toPpmFromPercent } from "./parse";
import { beijingDateTimeToMs } from "./time";
import {
  DEFAULT_REQUEST_TIMEOUT_MS,
  type QuoteHttpTransport,
} from "./transport";

const TENCENT_CHUNK_SIZE = 200;
const TENCENT_BATCH_DELAY_MS = 200;

export function buildTencentUrl(instruments: Array<{ id: string }>): string {
  const ids = instruments.map((instrument) => instrument.id).join(",");
  return `https://qt.gtimg.cn/q=${ids}`;
}

export function parseTencentTime(value: string): number | null {
  const match = value.trim().match(/^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})$/);
  if (!match) return null;
  return beijingDateTimeToMs(
    Number(match[1]),
    Number(match[2]),
    Number(match[3]),
    Number(match[4]),
    Number(match[5]),
    Number(match[6]),
  );
}

export function parseTencentQuotes(text: string): Map<string, QuoteSnapshot> {
  const quotes = new Map<string, QuoteSnapshot>();
  const pattern = /v_([a-z]{2}\d{6})="([^"]*)"/gi;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text)) !== null) {
    const instrumentId = match[1].toLowerCase();
    const fields = match[2].split("~");
    if (fields.length < 31) continue;
    const lastMilli = toMilli(fields[3]);
    if (lastMilli === null || lastMilli <= 0) continue;

    const prevCloseMilli = toMilli(fields[4]);
    let changeMilli = toMilli(fields[31]);
    if (changeMilli === null && prevCloseMilli !== null) {
      changeMilli = lastMilli - prevCloseMilli;
    }
    let changePpm = toPpmFromPercent(fields[32]);
    if (changePpm === null) {
      changePpm = computeChangePpm(changeMilli, prevCloseMilli);
    }

    quotes.set(instrumentId, {
      instrumentId,
      lastMilli,
      prevCloseMilli,
      openMilli: toMilli(fields[5]),
      highMilli: toMilli(fields[33]),
      lowMilli: toMilli(fields[34]),
      changeMilli,
      changePpm,
      quoteAt: parseTencentTime(fields[30]),
      source: "tencent",
    });
  }
  return quotes;
}

export async function fetchTencentQuotes(
  instruments: Instrument[],
  transport: QuoteHttpTransport,
  timeoutMs = DEFAULT_REQUEST_TIMEOUT_MS,
): Promise<Map<string, QuoteSnapshot>> {
  const unique = dedupeById(instruments);
  const quotes = new Map<string, QuoteSnapshot>();
  for (let start = 0; start < unique.length; start += TENCENT_CHUNK_SIZE) {
    const chunk = unique.slice(start, start + TENCENT_CHUNK_SIZE);
    if (chunk.length === 0) continue;
    if (start > 0) await sleep(TENCENT_BATCH_DELAY_MS);
    try {
      const response = await transport.getText(
        { url: buildTencentUrl(chunk), timeoutMs },
        "gbk",
      );
      for (const [id, snapshot] of parseTencentQuotes(response.body)) {
        quotes.set(id, snapshot);
      }
    } catch (error) {
      if (error instanceof CharsetUnsupportedError) throw error;
      const detail = error instanceof Error ? error.message : "未知错误";
      throw new Error(`腾讯行情请求失败：${detail}`);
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
