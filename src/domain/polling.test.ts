import { describe, expect, it } from "vitest";
import {
  MARKET_STALL_MS,
  canManualRefresh,
  createMarketActivityState,
  isMarketOpen,
  isQuoteSnapshotStale,
  isQuoteStale,
  nextMarketOpen,
  normalizePolling,
  updateMarketActivity,
} from "./polling";

function shanghai(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  second = 0,
): number {
  return Date.UTC(year, month - 1, day, hour - 8, minute, second);
}

describe("isMarketOpen", () => {
  it("opens on weekdays from 09:15 to 11:30 and 13:00 to 15:00 Asia/Shanghai", () => {
    // 2026-12-14 is a Monday.
    expect(isMarketOpen(shanghai(2026, 12, 14, 9, 14, 59))).toBe(false);
    expect(isMarketOpen(shanghai(2026, 12, 14, 9, 15, 0))).toBe(true);
    expect(isMarketOpen(shanghai(2026, 12, 14, 11, 29, 59))).toBe(true);
    expect(isMarketOpen(shanghai(2026, 12, 14, 11, 30, 0))).toBe(false);
    expect(isMarketOpen(shanghai(2026, 12, 14, 12, 59, 59))).toBe(false);
    expect(isMarketOpen(shanghai(2026, 12, 14, 13, 0, 0))).toBe(true);
    expect(isMarketOpen(shanghai(2026, 12, 14, 14, 59, 59))).toBe(true);
    expect(isMarketOpen(shanghai(2026, 12, 14, 15, 0, 0))).toBe(false);
  });

  it("is closed on weekends", () => {
    const saturday = shanghai(2026, 12, 19, 10, 0, 0);
    const sunday = shanghai(2026, 12, 20, 10, 0, 0);
    expect(isMarketOpen(saturday)).toBe(false);
    expect(isMarketOpen(sunday)).toBe(false);
  });
});

describe("nextMarketOpen", () => {
  it("returns the same-day open when before 09:15", () => {
    const now = shanghai(2026, 12, 14, 8, 0, 0);
    expect(nextMarketOpen(now)).toBe(shanghai(2026, 12, 14, 9, 15, 0));
  });

  it("skips the lunch break", () => {
    const now = shanghai(2026, 12, 14, 11, 45, 0);
    expect(nextMarketOpen(now)).toBe(shanghai(2026, 12, 14, 13, 0, 0));
  });

  it("rolls over to the next weekday after close and over weekends", () => {
    const afterClose = shanghai(2026, 12, 14, 15, 0, 1);
    expect(nextMarketOpen(afterClose)).toBe(shanghai(2026, 12, 15, 9, 15, 0));

    const fridayNight = shanghai(2026, 12, 18, 20, 0, 0);
    expect(nextMarketOpen(fridayNight)).toBe(shanghai(2026, 12, 21, 9, 15, 0));

    const saturday = shanghai(2026, 12, 19, 10, 0, 0);
    expect(nextMarketOpen(saturday)).toBe(shanghai(2026, 12, 21, 9, 15, 0));
  });
});

describe("market stall constants", () => {
  it("waits longer than the stale window before guessing a holiday", () => {
    expect(MARKET_STALL_MS).toBeGreaterThan(2 * 5000);
  });
});

describe("normalizePolling", () => {
  it("keeps valid settings and clamps the interval to 3–60 seconds", () => {
    expect(normalizePolling({ enabled: true, intervalMs: 5000 })).toEqual({
      enabled: true,
      intervalMs: 5000,
    });
    expect(normalizePolling({ enabled: true, intervalMs: 1000 }).intervalMs).toBe(
      3000,
    );
    expect(
      normalizePolling({ enabled: true, intervalMs: 120000 }).intervalMs,
    ).toBe(60000);
    expect(normalizePolling({ enabled: false, intervalMs: 5000 })).toEqual({
      enabled: false,
      intervalMs: 5000,
    });
  });

  it("falls back to the default interval for invalid values", () => {
    expect(normalizePolling({ enabled: true, intervalMs: NaN }).intervalMs).toBe(
      5000,
    );
    expect(
      normalizePolling({ enabled: true, intervalMs: 4321 }).intervalMs,
    ).toBe(4000);
  });
});

describe("isQuoteStale", () => {
  it("marks a quote stale only once it is older than two polling intervals", () => {
    const quoteAt = 1_000_000;
    expect(isQuoteStale(quoteAt, quoteAt + 10_000, 5000)).toBe(false);
    expect(isQuoteStale(quoteAt, quoteAt + 10_001, 5000)).toBe(true);
    expect(isQuoteStale(quoteAt, quoteAt + 6001, 3000)).toBe(true);
  });

  it("treats a missing timestamp or missing quote as stale", () => {
    expect(isQuoteStale(null, 1_000_000, 5000)).toBe(true);
    expect(isQuoteStale(undefined, 1_000_000, 5000)).toBe(true);
  });

  it("does not mark a future timestamp stale", () => {
    expect(isQuoteStale(1_000_000, 999_000, 5000)).toBe(false);
  });
});

describe("isQuoteSnapshotStale", () => {
  it("combines the missing-item flag with the time-based stale rule", () => {
    const now = 1_000_000;
    expect(isQuoteSnapshotStale(undefined, now, 5000)).toBe(false);
    expect(
      isQuoteSnapshotStale({ stale: true, quoteAt: now }, now, 5000),
    ).toBe(true);
    expect(
      isQuoteSnapshotStale({ stale: false, quoteAt: now - 10_001 }, now, 5000),
    ).toBe(true);
    expect(
      isQuoteSnapshotStale({ stale: false, quoteAt: now - 5000 }, now, 5000),
    ).toBe(false);
  });
});

describe("canManualRefresh", () => {
  it("allows the first click and then debounces for one second", () => {
    expect(canManualRefresh(null, 1000)).toBe(true);
    expect(canManualRefresh(1000, 1999)).toBe(false);
    expect(canManualRefresh(1000, 2000)).toBe(true);
  });
});

describe("updateMarketActivity", () => {
  const t0 = 1_000_000;

  it("is not possibly closed while quote timestamps keep advancing", () => {
    let state = createMarketActivityState();
    state = updateMarketActivity(state, { nowMs: t0, quoteAt: t0 - 1000 });
    expect(state.maybeClosed).toBe(false);
    state = updateMarketActivity(state, {
      nowMs: t0 + 5000,
      quoteAt: t0 + 4000,
    });
    expect(state.maybeClosed).toBe(false);
    expect(state.lastQuoteAt).toBe(t0 + 4000);
  });

  it("flags possibly closed when timestamps stall beyond the stall window", () => {
    let state = createMarketActivityState();
    state = updateMarketActivity(state, { nowMs: t0, quoteAt: t0 - 1000 });
    state = updateMarketActivity(state, {
      nowMs: t0 + MARKET_STALL_MS - 1,
      quoteAt: t0 - 1000,
    });
    expect(state.maybeClosed).toBe(false);
    state = updateMarketActivity(state, {
      nowMs: t0 + MARKET_STALL_MS,
      quoteAt: t0 - 1000,
    });
    expect(state.maybeClosed).toBe(true);
  });

  it("flags an already-old first timestamp immediately and stays flagged until it advances", () => {
    let state = createMarketActivityState();
    state = updateMarketActivity(state, {
      nowMs: t0,
      quoteAt: t0 - MARKET_STALL_MS - 1,
    });
    expect(state.maybeClosed).toBe(true);
    state = updateMarketActivity(state, {
      nowMs: t0 + 5000,
      quoteAt: t0 - MARKET_STALL_MS - 1,
    });
    expect(state.maybeClosed).toBe(true);
    state = updateMarketActivity(state, {
      nowMs: t0 + 6000,
      quoteAt: t0 + 5500,
    });
    expect(state.maybeClosed).toBe(false);
  });

  it("handles a missing timestamp without crashing and clears on recovery", () => {
    let state = createMarketActivityState();
    state = updateMarketActivity(state, { nowMs: t0, quoteAt: null });
    state = updateMarketActivity(state, {
      nowMs: t0 + MARKET_STALL_MS,
      quoteAt: null,
    });
    expect(state.maybeClosed).toBe(true);
    state = updateMarketActivity(state, {
      nowMs: t0 + MARKET_STALL_MS + 5000,
      quoteAt: t0 + MARKET_STALL_MS + 4000,
    });
    expect(state.maybeClosed).toBe(false);
  });
});
