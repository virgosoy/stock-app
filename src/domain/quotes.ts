import { formatMilli, formatPrice, roundDiv } from "./money";

export type QuoteSource = "eastmoney" | "tencent" | "sina";

export const QUOTE_SOURCE_LABELS: Record<QuoteSource, string> = {
  eastmoney: "东方财富",
  tencent: "腾讯",
  sina: "新浪",
};

export interface QuoteSnapshot {
  instrumentId: string;
  lastMilli: number | null;
  prevCloseMilli: number | null;
  openMilli: number | null;
  highMilli: number | null;
  lowMilli: number | null;
  changeMilli: number | null;
  changePpm: number | null;
  quoteAt: number | null;
  source: QuoteSource;
  stale?: boolean;
}

export function mergeQuoteSnapshots(
  previous: ReadonlyMap<string, QuoteSnapshot>,
  requestedIds: string[],
  incoming: ReadonlyMap<string, QuoteSnapshot>,
): Map<string, QuoteSnapshot> {
  const merged = new Map(previous);
  for (const id of requestedIds) {
    const fresh = incoming.get(id);
    if (fresh) {
      merged.set(id, { ...fresh, stale: false });
      continue;
    }
    const prior = previous.get(id);
    if (prior) merged.set(id, { ...prior, stale: true });
  }
  return merged;
}

export function formatQuotePrice(
  quote: QuoteSnapshot | undefined,
  priceDecimals: 2 | 3,
): string {
  if (!quote || quote.lastMilli === null || quote.lastMilli <= 0) return "—";
  return formatPrice(quote.lastMilli, priceDecimals);
}

export function formatQuotePriceValue(
  milli: number | null | undefined,
  priceDecimals: 2 | 3,
): string {
  if (milli === null || milli === undefined || milli <= 0) return "—";
  return formatPrice(milli, priceDecimals);
}

export function formatQuoteChange(
  changeMilli: number | null | undefined,
  priceDecimals: 2 | 3,
): string {
  if (changeMilli === null || changeMilli === undefined) return "—";
  if (changeMilli === 0) return formatMilli(0, priceDecimals);
  const sign = changeMilli > 0 ? "+" : "-";
  return `${sign}${formatMilli(Math.abs(changeMilli), priceDecimals)}`;
}

export function formatQuoteChangePercent(
  changePpm: number | null | undefined,
): string {
  if (changePpm === null || changePpm === undefined) return "—";
  if (changePpm === 0) return "0.00%";
  const sign = changePpm > 0 ? "+" : "-";
  const hundredths = roundDiv(Math.abs(changePpm), 100);
  const whole = Math.floor(hundredths / 100);
  const frac = String(hundredths % 100).padStart(2, "0");
  return `${sign}${whole}.${frac}%`;
}

export function quoteChangeTone(
  changeMilli: number | null | undefined,
): "up" | "down" | "" {
  if (!changeMilli) return "";
  return changeMilli > 0 ? "up" : "down";
}
