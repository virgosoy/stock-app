import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import type { PollingSettings } from "../domain/types";
import {
  QuotePoller,
  backoffIntervalMs,
  type PollingEnv,
  type PollingState,
} from "./poller";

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

const MONDAY_OPEN = shanghai(2026, 12, 14, 10, 0, 0);

interface Harness {
  settings: PollingSettings;
  ids: string[];
  visible: boolean;
  quoteAt: number | null;
  refreshResult: boolean;
  refresh: Mock<() => Promise<boolean>>;
  states: PollingState[];
  poller: QuotePoller;
  env: PollingEnv;
}

function createHarness(options: {
  now: number;
  settings?: PollingSettings;
  ids?: string[];
  quoteAt?: number | null;
  stallMs?: number;
}): Harness {
  vi.setSystemTime(options.now);
  const harness: Harness = {
    settings: options.settings ?? { enabled: true, intervalMs: 5000 },
    ids: options.ids ?? ["sh600519"],
    visible: true,
    quoteAt:
      options.quoteAt === undefined ? options.now - 1000 : options.quoteAt,
    refreshResult: true,
    refresh: vi.fn(async () => harness.refreshResult) as Mock<() => Promise<boolean>>,
    states: [],
    env: {
      now: () => Date.now(),
      isVisible: () => harness.visible,
      setTimeout: (callback, ms) => setTimeout(callback, ms),
      clearTimeout: (handle) => clearTimeout(handle),
    },
    poller: undefined as unknown as QuotePoller,
  };
  harness.poller = new QuotePoller({
    env: harness.env,
    getSettings: () => harness.settings,
    getInstrumentIds: () => harness.ids,
    refresh: () => harness.refresh() as Promise<boolean>,
    getLatestQuoteAt: () => harness.quoteAt,
    onStateChange: (state) => harness.states.push(state),
    stallMs: options.stallMs,
  });
  return harness;
}

async function advance(ms: number): Promise<void> {
  await vi.advanceTimersByTimeAsync(ms);
}

describe("QuotePoller", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("polls at the configured interval while visible and in session", async () => {
    const h = createHarness({ now: MONDAY_OPEN });
    h.poller.start();
    expect(h.states.at(-1)?.status).toBe("checking");
    await advance(4999);
    expect(h.refresh).not.toHaveBeenCalled();
    await advance(1);
    expect(h.refresh).toHaveBeenCalledTimes(1);
    await advance(5000);
    expect(h.refresh).toHaveBeenCalledTimes(2);
    expect(h.states.at(-1)?.status).toBe("trading");
  });

  it("stays checking instead of claiming online before quote evidence", async () => {
    const h = createHarness({ now: MONDAY_OPEN });
    h.refreshResult = false;
    h.poller.start();
    await advance(10_000);
    expect(h.refresh).toHaveBeenCalled();
    expect(h.states.at(-1)?.status).toBe("checking");
    h.refreshResult = true;
    await advance(5000);
    expect(h.states.at(-1)?.status).toBe("trading");
  });

  it("pauses while hidden and refreshes once immediately when visible again", async () => {
    const h = createHarness({ now: MONDAY_OPEN });
    h.poller.start();
    h.visible = false;
    h.poller.onVisibilityChange();
    await advance(30_000);
    expect(h.refresh).not.toHaveBeenCalled();

    h.visible = true;
    h.poller.onVisibilityChange();
    await advance(0);
    expect(h.refresh).toHaveBeenCalledTimes(1);

    await advance(5000);
    expect(h.refresh).toHaveBeenCalledTimes(2);
  });

  it("does not drop the immediate refresh when becoming visible mid-request", async () => {
    const h = createHarness({ now: MONDAY_OPEN });
    let resolveFirst: ((value: boolean) => void) | null = null;
    h.refresh.mockImplementationOnce(
      () =>
        new Promise<boolean>((resolve) => {
          resolveFirst = resolve;
        }),
    );
    h.poller.start();
    await advance(5000);
    expect(h.refresh).toHaveBeenCalledTimes(1);

    h.visible = false;
    h.poller.onVisibilityChange();
    h.visible = true;
    h.poller.onVisibilityChange();
    await advance(0);
    expect(h.refresh).toHaveBeenCalledTimes(1);

    resolveFirst!(true);
    await advance(0);
    expect(h.refresh).toHaveBeenCalledTimes(2);
  });

  it("does not poll outside market session and starts at the next open", async () => {
    const lunch = shanghai(2026, 12, 14, 11, 45, 0);
    const h = createHarness({ now: lunch });
    h.poller.start();
    await advance(shanghai(2026, 12, 14, 13, 0, 0) - lunch - 1);
    expect(h.refresh).not.toHaveBeenCalled();
    expect(h.states.at(-1)?.status).toBe("closed");

    await advance(1); // 13:00:00 — wake up and schedule the next poll
    expect(h.refresh).not.toHaveBeenCalled();
    h.quoteAt = Date.now() - 1000;
    await advance(5000);
    expect(h.refresh).toHaveBeenCalledTimes(1);
    expect(h.states.at(-1)?.status).toBe("trading");
  });

  it("refreshes immediately on visibility restore even when the market is closed", async () => {
    const evening = shanghai(2026, 12, 14, 20, 0, 0);
    const h = createHarness({ now: evening });
    h.poller.start();
    await advance(60_000);
    expect(h.refresh).not.toHaveBeenCalled();

    h.visible = false;
    h.poller.onVisibilityChange();
    h.visible = true;
    h.poller.onVisibilityChange();
    await advance(0);
    expect(h.refresh).toHaveBeenCalledTimes(1);
    await advance(120_000);
    expect(h.refresh).toHaveBeenCalledTimes(1);
  });

  it("applies interval and enabled changes immediately", async () => {
    const h = createHarness({
      now: MONDAY_OPEN,
      settings: { enabled: true, intervalMs: 30_000 },
    });
    h.poller.start();
    await advance(1000);
    h.settings = { enabled: true, intervalMs: 5000 };
    h.poller.onStoreChange();
    await advance(5000);
    expect(h.refresh).toHaveBeenCalledTimes(1);

    h.settings = { enabled: false, intervalMs: 5000 };
    h.poller.onStoreChange();
    await advance(60_000);
    expect(h.refresh).toHaveBeenCalledTimes(1);
    expect(h.states.at(-1)?.status).toBe("paused");
  });

  it("does not poll when there are no instruments to quote", async () => {
    const h = createHarness({ now: MONDAY_OPEN, ids: [] });
    h.poller.start();
    await advance(60_000);
    expect(h.refresh).not.toHaveBeenCalled();
    expect(h.states.at(-1)?.status).toBe("paused");
  });

  it("starts polling when the first instrument is added", async () => {
    const h = createHarness({ now: MONDAY_OPEN, ids: [] });
    h.poller.start();
    await advance(1000);
    h.ids.push("sh600519");
    h.poller.onStoreChange();
    await advance(5000);
    expect(h.refresh).toHaveBeenCalledTimes(1);
  });

  it("flags possibly closed when quote timestamps stop advancing in session", async () => {
    const h = createHarness({
      now: MONDAY_OPEN,
      quoteAt: MONDAY_OPEN - 1000,
      stallMs: 15_000,
    });
    h.poller.start();
    await advance(5000);
    expect(h.states.at(-1)?.status).toBe("trading");
    await advance(15_000);
    expect(h.states.at(-1)?.status).toBe("maybe-closed");
    expect(h.states.at(-1)?.maybeClosed).toBe(true);

    h.quoteAt = Date.now() + 1000;
    await advance(5000);
    expect(h.states.at(-1)?.status).toBe("trading");
    expect(h.states.at(-1)?.maybeClosed).toBe(false);
  });

  it("does not guess a holiday just because requests are failing", async () => {
    const h = createHarness({
      now: MONDAY_OPEN,
      quoteAt: MONDAY_OPEN - 1000,
      stallMs: 15_000,
    });
    h.poller.start();
    await advance(5000);
    h.refreshResult = false;
    await advance(30_000);
    expect(h.states.at(-1)?.status).toBe("trading");
    expect(h.states.at(-1)?.maybeClosed).toBe(false);
  });

  it("stops all timers when stopped", async () => {
    const h = createHarness({ now: MONDAY_OPEN });
    h.poller.start();
    h.poller.stop();
    await advance(60_000);
    expect(h.refresh).not.toHaveBeenCalled();
  });

  it("backs off by 1.5x on failures up to 30s and restores the configured interval on success", async () => {
    const h = createHarness({ now: MONDAY_OPEN });
    h.refreshResult = false;
    h.poller.start();

    await advance(5000);
    expect(h.refresh).toHaveBeenCalledTimes(1);
    await advance(7499);
    expect(h.refresh).toHaveBeenCalledTimes(1);
    await advance(1);
    expect(h.refresh).toHaveBeenCalledTimes(2);

    await advance(11_250);
    expect(h.refresh).toHaveBeenCalledTimes(3);

    await advance(16_875);
    expect(h.refresh).toHaveBeenCalledTimes(4);

    await advance(25_313);
    expect(h.refresh).toHaveBeenCalledTimes(5);

    await advance(30_000);
    expect(h.refresh).toHaveBeenCalledTimes(6);
    await advance(30_000);
    expect(h.refresh).toHaveBeenCalledTimes(7);

    h.refreshResult = true;
    await advance(30_000);
    expect(h.refresh).toHaveBeenCalledTimes(8);
    await advance(5_000);
    expect(h.refresh).toHaveBeenCalledTimes(9);
    await advance(4_999);
    expect(h.refresh).toHaveBeenCalledTimes(9);
    await advance(1);
    expect(h.refresh).toHaveBeenCalledTimes(10);
  });
});

describe("backoffIntervalMs", () => {
  it("grows by 1.5x per failure, caps at 30s, and never shortens the base interval", () => {
    expect(backoffIntervalMs(5000, 0)).toBe(5000);
    expect(backoffIntervalMs(5000, 1)).toBe(7500);
    expect(backoffIntervalMs(5000, 2)).toBe(11250);
    expect(backoffIntervalMs(5000, 3)).toBe(16875);
    expect(backoffIntervalMs(5000, 4)).toBe(25313);
    expect(backoffIntervalMs(5000, 5)).toBe(30000);
    expect(backoffIntervalMs(5000, 20)).toBe(30000);
    expect(backoffIntervalMs(60000, 1)).toBe(60000);
  });
});
