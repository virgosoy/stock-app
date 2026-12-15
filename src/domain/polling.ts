import type { PollingSettings } from "./types";
import { DEFAULT_POLLING } from "./types";

const SHANGHAI_OFFSET_MS = 8 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

function minutesToMs(hours: number, minutes: number): number {
  return (hours * 60 + minutes) * 60 * 1000;
}

const MORNING_START = minutesToMs(9, 15);
const MORNING_END = minutesToMs(11, 30);
const AFTERNOON_START = minutesToMs(13, 0);
const AFTERNOON_END = minutesToMs(15, 0);

export const POLLING_MIN_MS = 3_000;
export const POLLING_MAX_MS = 60_000;
export const MANUAL_REFRESH_DEBOUNCE_MS = 1_000;
export const MARKET_STALL_MS = 2 * 60 * 1000;

export function normalizePolling(settings: PollingSettings): PollingSettings {
  const raw = Number(settings.intervalMs);
  let intervalMs: number;
  if (!Number.isFinite(raw)) {
    intervalMs = DEFAULT_POLLING.intervalMs;
  } else {
    intervalMs = Math.round(raw / 1000) * 1000;
    intervalMs = Math.min(
      POLLING_MAX_MS,
      Math.max(POLLING_MIN_MS, intervalMs),
    );
  }
  return { enabled: Boolean(settings.enabled), intervalMs };
}

export function isQuoteStale(
  quoteAt: number | null | undefined,
  nowMs: number,
  intervalMs: number,
): boolean {
  if (quoteAt === null || quoteAt === undefined) return true;
  const interval = Number.isFinite(intervalMs) && intervalMs > 0
    ? intervalMs
    : DEFAULT_POLLING.intervalMs;
  return nowMs - quoteAt > 2 * interval;
}

export function isQuoteSnapshotStale(
  quote: { stale?: boolean; quoteAt: number | null } | undefined,
  nowMs: number,
  intervalMs: number,
): boolean {
  if (!quote) return false;
  return Boolean(quote.stale) || isQuoteStale(quote.quoteAt, nowMs, intervalMs);
}

export function canManualRefresh(
  lastRefreshAt: number | null,
  nowMs: number,
): boolean {
  return (
    lastRefreshAt === null ||
    nowMs - lastRefreshAt >= MANUAL_REFRESH_DEBOUNCE_MS
  );
}

export interface MarketActivityState {
  lastQuoteAt: number | null;
  lastAdvanceAt: number | null;
  maybeClosed: boolean;
}

export function createMarketActivityState(): MarketActivityState {
  return { lastQuoteAt: null, lastAdvanceAt: null, maybeClosed: false };
}

export function updateMarketActivity(
  state: MarketActivityState,
  sample: { nowMs: number; quoteAt: number | null },
  stallMs = MARKET_STALL_MS,
): MarketActivityState {
  const { nowMs, quoteAt } = sample;
  if (quoteAt === null) {
    const lastAdvanceAt = state.lastAdvanceAt ?? nowMs;
    const maybeClosed =
      state.maybeClosed || nowMs - lastAdvanceAt >= stallMs;
    return { ...state, lastAdvanceAt, maybeClosed };
  }
  if (state.lastQuoteAt === null) {
    if (nowMs - quoteAt > stallMs) {
      return {
        lastQuoteAt: quoteAt,
        lastAdvanceAt: nowMs - stallMs,
        maybeClosed: true,
      };
    }
    return { lastQuoteAt: quoteAt, lastAdvanceAt: nowMs, maybeClosed: false };
  }
  if (quoteAt > state.lastQuoteAt) {
    return { lastQuoteAt: quoteAt, lastAdvanceAt: nowMs, maybeClosed: false };
  }
  const lastAdvanceAt = state.lastAdvanceAt ?? nowMs;
  const maybeClosed =
    state.maybeClosed || nowMs - lastAdvanceAt >= stallMs;
  return {
    lastQuoteAt: state.lastQuoteAt,
    lastAdvanceAt,
    maybeClosed,
  };
}

export function isMarketOpen(nowMs: number): boolean {
  const local = new Date(nowMs + SHANGHAI_OFFSET_MS);
  const weekday = local.getUTCDay();
  if (weekday === 0 || weekday === 6) return false;
  const msOfDay =
    ((local.getUTCHours() * 60 + local.getUTCMinutes()) * 60 +
      local.getUTCSeconds()) *
      1000 +
    local.getUTCMilliseconds();
  return (
    (msOfDay >= MORNING_START && msOfDay < MORNING_END) ||
    (msOfDay >= AFTERNOON_START && msOfDay < AFTERNOON_END)
  );
}

export function nextMarketOpen(nowMs: number): number {
  const local = new Date(nowMs + SHANGHAI_OFFSET_MS);
  const dayStart =
    Date.UTC(
      local.getUTCFullYear(),
      local.getUTCMonth(),
      local.getUTCDate(),
    ) - SHANGHAI_OFFSET_MS;
  const sessionStarts = [MORNING_START, AFTERNOON_START];
  for (let offset = 0; offset < 14; offset += 1) {
    const base = dayStart + offset * DAY_MS;
    const weekday = new Date(base + SHANGHAI_OFFSET_MS).getUTCDay();
    if (weekday === 0 || weekday === 6) continue;
    for (const start of sessionStarts) {
      const candidate = base + start;
      if (candidate > nowMs) return candidate;
    }
  }
  throw new Error("无法计算下一个开市时间");
}
