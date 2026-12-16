import type { InstrumentKind } from "../../domain/types";
import { formatYuan2 } from "../../domain/money";

export function signedYuan(milli: number): string {
  const sign = milli > 0 ? "+" : milli < 0 ? "-" : "";
  return `${sign}${formatYuan2(Math.abs(milli))}`;
}

export function signTone(milli: number | null): "up" | "down" | "" {
  if (milli === null || milli === 0) return "";
  return milli > 0 ? "up" : "down";
}

export function kindLabel(kind: InstrumentKind): string {
  return kind === "stock" ? "股票" : kind === "etf" ? "ETF" : "指数";
}
