import { describe, expect, it, vi } from "vitest";
import type { QuoteSnapshot, QuoteSource } from "../domain/quotes";
import { CharsetUnsupportedError } from "./encoding";
import {
  CIRCUIT_BREAK_MS,
  FAILOVER_RETRY_DELAY_MS,
  QuoteFailover,
  type SourceAttempt,
} from "./failover";

function snapshot(source: QuoteSource): QuoteSnapshot {
  return {
    instrumentId: "sh600519",
    lastMilli: 1_542_000,
    prevCloseMilli: 1_504_400,
    openMilli: null,
    highMilli: null,
    lowMilli: null,
    changeMilli: 37_600,
    changePpm: 25_000,
    quoteAt: 1_760_000_000_000,
    source,
  };
}

function createHarness(sources: QuoteSource[] = ["eastmoney", "tencent", "sina"]) {
  let now = 1_000_000;
  const sleeps: number[] = [];
  const failover = new QuoteFailover({
    sources,
    now: () => now,
    sleep: async (ms) => {
      sleeps.push(ms);
    },
  });
  return {
    failover,
    sleeps,
    get now() {
      return now;
    },
    advance(ms: number) {
      now += ms;
    },
  };
}

function ok(source: QuoteSource): Map<string, QuoteSnapshot> {
  return new Map([["sh600519", snapshot(source)]]);
}

describe("QuoteFailover", () => {
  it("uses eastmoney first and ends the round on success without mixing sources", async () => {
    const h = createHarness();
    const calls: QuoteSource[] = [];
    const attempt: SourceAttempt = async (source) => {
      calls.push(source);
      return ok(source);
    };
    const result = await h.failover.runRound(attempt);
    expect(result.ok).toBe(true);
    expect(result.source).toBe("eastmoney");
    expect(result.quotes.get("sh600519")?.source).toBe("eastmoney");
    expect(calls).toEqual(["eastmoney"]);
    expect(h.failover.activeSource).toBe("eastmoney");
  });

  it("retries a failed source once after 300ms before switching", async () => {
    const h = createHarness();
    const calls: QuoteSource[] = [];
    let eastmoneyAttempts = 0;
    const attempt: SourceAttempt = async (source) => {
      calls.push(source);
      if (source === "eastmoney") {
        eastmoneyAttempts += 1;
        if (eastmoneyAttempts === 1) throw new Error("east down");
      }
      return ok(source);
    };
    const result = await h.failover.runRound(attempt);
    expect(result.ok).toBe(true);
    expect(result.source).toBe("eastmoney");
    expect(calls).toEqual(["eastmoney", "eastmoney"]);
    expect(h.sleeps).toEqual([FAILOVER_RETRY_DELAY_MS]);
    expect(h.failover.getState("eastmoney")).toEqual({
      failureCount: 0,
      health: "healthy",
      circuitOpenUntil: null,
    });
  });

  it("marks a source degraded after two failures and switches in the same round", async () => {
    const h = createHarness();
    const calls: QuoteSource[] = [];
    const attempt: SourceAttempt = async (source) => {
      calls.push(source);
      if (source === "eastmoney") throw new Error("east down");
      return ok(source);
    };
    const result = await h.failover.runRound(attempt);
    expect(result.ok).toBe(true);
    expect(result.source).toBe("tencent");
    expect(calls).toEqual(["eastmoney", "eastmoney", "tencent"]);
    expect(h.sleeps).toEqual([300]);
    expect(h.failover.getState("eastmoney")).toEqual({
      failureCount: 2,
      health: "degraded",
      circuitOpenUntil: null,
    });
    expect(h.failover.activeSource).toBe("tencent");
  });

  it("marks a degraded source down on its next failure and opens a 60s circuit", async () => {
    const h = createHarness();
    const calls: QuoteSource[] = [];
    const attempt: SourceAttempt = async (source) => {
      calls.push(source);
      if (source === "eastmoney") throw new Error("east down");
      return ok(source);
    };
    await h.failover.runRound(attempt); // eastmoney fails twice -> degraded
    expect(calls).toEqual(["eastmoney", "eastmoney", "tencent"]);
    expect(h.sleeps).toHaveLength(1);

    calls.length = 0;
    const second = await h.failover.runRound(attempt); // one failure -> down
    expect(second.ok).toBe(true);
    expect(calls).toEqual(["eastmoney", "tencent"]);
    expect(h.sleeps).toHaveLength(1);
    const state = h.failover.getState("eastmoney")!;
    expect(state.failureCount).toBe(3);
    expect(state.health).toBe("down");
    expect(state.circuitOpenUntil).toBe(h.now + CIRCUIT_BREAK_MS);

    calls.length = 0;
    await h.failover.runRound(attempt);
    expect(calls).toEqual(["tencent"]);
  });

  it("skips an open circuit until 60 seconds pass, then half-open probes once", async () => {
    const h = createHarness();
    let eastHealthy = false;
    const calls: QuoteSource[] = [];
    const attempt: SourceAttempt = async (source) => {
      calls.push(source);
      if (source === "eastmoney" && !eastHealthy) throw new Error("east down");
      return ok(source);
    };
    // Drive eastmoney from healthy -> degraded -> down.
    await h.failover.runRound(attempt);
    await h.failover.runRound(attempt);
    expect(h.failover.getState("eastmoney")?.health).toBe("down");
    const openedAt = h.now;
    calls.length = 0;

    h.advance(CIRCUIT_BREAK_MS - 1);
    await h.failover.runRound(attempt);
    expect(calls).toEqual(["tencent"]);

    h.advance(1);
    calls.length = 0;
    eastHealthy = true;
    const probe = await h.failover.runRound(attempt);
    expect(probe.source).toBe("eastmoney");
    expect(calls).toEqual(["eastmoney"]);
    expect(h.failover.getState("eastmoney")).toEqual({
      failureCount: 0,
      health: "healthy",
      circuitOpenUntil: null,
    });
    expect(h.now).toBeGreaterThan(openedAt);
  });

  it("re-opens the circuit when a half-open probe fails", async () => {
    const h = createHarness();
    const attempt: SourceAttempt = async (source) => {
      if (source === "eastmoney") throw new Error("east down");
      return ok(source);
    };
    await h.failover.runRound(attempt);
    await h.failover.runRound(attempt);
    expect(h.failover.getState("eastmoney")?.health).toBe("down");

    h.advance(CIRCUIT_BREAK_MS);
    await h.failover.runRound(attempt);
    const state = h.failover.getState("eastmoney")!;
    expect(state.health).toBe("down");
    expect(state.circuitOpenUntil).toBe(h.now + CIRCUIT_BREAK_MS);
  });

  it("returns failure with all source errors when every source fails", async () => {
    const h = createHarness();
    const calls: QuoteSource[] = [];
    const attempt: SourceAttempt = async (source) => {
      calls.push(source);
      throw new Error(`${source} down`);
    };
    const result = await h.failover.runRound(attempt);
    expect(result.ok).toBe(false);
    expect(result.source).toBeNull();
    expect(result.quotes.size).toBe(0);
    expect(result.error).toContain("eastmoney down");
    expect(result.error).toContain("tencent down");
    expect(result.error).toContain("sina down");
    expect(calls).toEqual([
      "eastmoney",
      "eastmoney",
      "tencent",
      "tencent",
      "sina",
      "sina",
    ]);
    expect(h.sleeps).toEqual([300, 300, 300]);
  });

  it("reports circuit-open sources when all sources are tripped", async () => {
    const h = createHarness();
    const calls: QuoteSource[] = [];
    const attempt: SourceAttempt = async (source) => {
      calls.push(source);
      throw new Error(`${source} down`);
    };
    await h.failover.runRound(attempt); // all degraded
    await h.failover.runRound(attempt); // all down
    calls.length = 0;

    const result = await h.failover.runRound(attempt);
    expect(result.ok).toBe(false);
    expect(calls).toEqual([]);
    expect(result.error).toContain("熔断中");
  });

  it("clears the failure count when a degraded source succeeds", async () => {
    const h = createHarness();
    let eastDown = true;
    const attempt: SourceAttempt = async (source) => {
      if (source === "eastmoney" && eastDown) throw new Error("east down");
      return ok(source);
    };
    await h.failover.runRound(attempt);
    expect(h.failover.getState("eastmoney")?.health).toBe("degraded");
    eastDown = false;
    const result = await h.failover.runRound(attempt);
    expect(result.source).toBe("eastmoney");
    expect(h.failover.getState("eastmoney")).toEqual({
      failureCount: 0,
      health: "healthy",
      circuitOpenUntil: null,
    });
  });

  it("stops the round on charset errors without retrying or trying later sources", async () => {
    const h = createHarness();
    const calls: QuoteSource[] = [];
    const attempt: SourceAttempt = async (source) => {
      calls.push(source);
      if (source === "eastmoney") throw new Error("east down");
      throw new CharsetUnsupportedError("cannot decode gbk");
    };
    const result = await h.failover.runRound(attempt);
    expect(result.ok).toBe(false);
    expect(result.charsetUnsupported).toBe(true);
    expect(calls).toEqual(["eastmoney", "eastmoney", "tencent"]);
  });

  it("only uses the configured sources after setSources narrows them", async () => {
    const h = createHarness();
    h.failover.setSources(["eastmoney"]);
    const attempt = vi.fn(async (source: QuoteSource) => ok(source));
    await h.failover.runRound(attempt);
    expect(attempt.mock.calls.map((call) => call[0])).toEqual(["eastmoney"]);
    expect(h.failover.getState("tencent")).toBeUndefined();
  });
});
