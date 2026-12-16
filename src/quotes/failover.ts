import {
  QUOTE_SOURCE_LABELS,
  type QuoteSnapshot,
  type QuoteSource,
} from "../domain/quotes";
import { CharsetUnsupportedError } from "./encoding";

export const FAILOVER_RETRY_DELAY_MS = 300;
export const CIRCUIT_BREAK_MS = 60_000;
export const DEGRADED_FAILURE_COUNT = 2;
export const DOWN_FAILURE_COUNT = 3;

export type SourceHealth = "healthy" | "degraded" | "down";

export interface SourceFailoverState {
  failureCount: number;
  health: SourceHealth;
  circuitOpenUntil: number | null;
}

export interface QuoteFailoverOptions {
  sources: QuoteSource[];
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  retryDelayMs?: number;
  circuitMs?: number;
}

export type SourceAttempt = (
  source: QuoteSource,
) => Promise<Map<string, QuoteSnapshot>>;

export interface RoundResult {
  ok: boolean;
  source: QuoteSource | null;
  quotes: Map<string, QuoteSnapshot>;
  error: string;
  charsetUnsupported: boolean;
}

type AttemptOutcome =
  | { ok: true; quotes: Map<string, QuoteSnapshot> }
  | { ok: false; error: string; charsetUnsupported: boolean };

export class QuoteFailover {
  private sources: QuoteSource[];
  private readonly states = new Map<QuoteSource, SourceFailoverState>();
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly retryDelayMs: number;
  private readonly circuitMs: number;
  activeSource: QuoteSource | null = null;

  constructor(options: QuoteFailoverOptions) {
    this.now = options.now ?? (() => Date.now());
    this.sleep =
      options.sleep ??
      ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    this.retryDelayMs = options.retryDelayMs ?? FAILOVER_RETRY_DELAY_MS;
    this.circuitMs = options.circuitMs ?? CIRCUIT_BREAK_MS;
    this.sources = [];
    this.setSources(options.sources);
  }

  setSources(sources: QuoteSource[]): void {
    this.sources = [...new Set(sources)];
    for (const source of this.sources) {
      if (!this.states.has(source)) {
        this.states.set(source, {
          failureCount: 0,
          health: "healthy",
          circuitOpenUntil: null,
        });
      }
    }
    for (const source of [...this.states.keys()]) {
      if (!this.sources.includes(source)) this.states.delete(source);
    }
    if (this.activeSource && !this.sources.includes(this.activeSource)) {
      this.activeSource = null;
    }
  }

  getSources(): QuoteSource[] {
    return [...this.sources];
  }

  getState(source: QuoteSource): SourceFailoverState | undefined {
    const state = this.states.get(source);
    return state ? { ...state } : undefined;
  }

  async runRound(attempt: SourceAttempt): Promise<RoundResult> {
    const errors: string[] = [];
    for (const source of this.sources) {
      const state = this.states.get(source);
      if (!state) continue;
      const now = this.now();
      if (
        state.health === "down" &&
        state.circuitOpenUntil !== null &&
        now < state.circuitOpenUntil
      ) {
        errors.push(`${QUOTE_SOURCE_LABELS[source]}熔断中`);
        continue;
      }

      const outcome = await this.trySource(source, state, attempt);
      if (outcome.ok) {
        state.failureCount = 0;
        state.health = "healthy";
        state.circuitOpenUntil = null;
        this.activeSource = source;
        return {
          ok: true,
          source,
          quotes: outcome.quotes,
          error: "",
          charsetUnsupported: false,
        };
      }
      if (outcome.charsetUnsupported) {
        return {
          ok: false,
          source: null,
          quotes: new Map(),
          error: outcome.error,
          charsetUnsupported: true,
        };
      }
      errors.push(outcome.error);
    }
    return {
      ok: false,
      source: null,
      quotes: new Map(),
      error: errors.length ? errors.join("；") : "没有可用的行情源",
      charsetUnsupported: false,
    };
  }

  private async trySource(
    source: QuoteSource,
    state: SourceFailoverState,
    attempt: SourceAttempt,
  ): Promise<AttemptOutcome> {
    const isHalfOpenProbe = state.health === "down";
    const first = await this.attemptOnce(source, attempt);
    if (first.ok) return first;
    if (first.charsetUnsupported) return first;

    if (isHalfOpenProbe) {
      this.markDown(state);
      return first;
    }

    const failuresAfterFirst = this.bumpFailure(state);
    if (state.health === "down" || failuresAfterFirst >= DEGRADED_FAILURE_COUNT) {
      return first;
    }

    await this.sleep(this.retryDelayMs);
    const second = await this.attemptOnce(source, attempt);
    if (second.ok) return second;
    if (second.charsetUnsupported) return second;

    this.bumpFailure(state);
    return second;
  }

  private bumpFailure(state: SourceFailoverState): number {
    state.failureCount = Math.min(
      DOWN_FAILURE_COUNT,
      state.failureCount + 1,
    );
    if (state.failureCount >= DOWN_FAILURE_COUNT) {
      this.markDown(state);
    } else if (state.failureCount >= DEGRADED_FAILURE_COUNT) {
      state.health = "degraded";
    }
    return state.failureCount;
  }

  private markDown(state: SourceFailoverState): void {
    state.failureCount = Math.max(state.failureCount, DOWN_FAILURE_COUNT);
    state.health = "down";
    state.circuitOpenUntil = this.now() + this.circuitMs;
  }

  private async attemptOnce(
    source: QuoteSource,
    attempt: SourceAttempt,
  ): Promise<AttemptOutcome> {
    try {
      const quotes = await attempt(source);
      return { ok: true, quotes };
    } catch (error) {
      if (error instanceof CharsetUnsupportedError) {
        return {
          ok: false,
          error: error.message,
          charsetUnsupported: true,
        };
      }
      const detail =
        error instanceof Error && error.message ? error.message : "请求失败";
      return { ok: false, error: detail, charsetUnsupported: false };
    }
  }
}
