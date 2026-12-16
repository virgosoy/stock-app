import type { PollingSettings } from "../domain/types";
import {
  createMarketActivityState,
  isMarketOpen,
  nextMarketOpen,
  normalizePolling,
  updateMarketActivity,
  type MarketActivityState,
} from "../domain/polling";

export const FAILURE_BACKOFF_FACTOR = 1.5;
export const MAX_BACKOFF_INTERVAL_MS = 30_000;

export function backoffIntervalMs(
  baseIntervalMs: number,
  consecutiveFailures: number,
): number {
  if (consecutiveFailures <= 0) return baseIntervalMs;
  const grown =
    baseIntervalMs * Math.pow(FAILURE_BACKOFF_FACTOR, consecutiveFailures);
  // Cap the backed-off interval at 30s without shortening a user-chosen
  // interval that is already longer than the cap.
  return Math.round(
    Math.max(baseIntervalMs, Math.min(MAX_BACKOFF_INTERVAL_MS, grown)),
  );
}

export type PollingStatus =
  | "checking"
  | "trading"
  | "maybe-closed"
  | "closed"
  | "paused";

export interface PollingState {
  status: PollingStatus;
  maybeClosed: boolean;
}

export type TimerHandle = ReturnType<typeof setTimeout> | number;

export interface PollingEnv {
  now(): number;
  isVisible(): boolean;
  setTimeout(callback: () => void, ms: number): TimerHandle;
  clearTimeout(handle: TimerHandle): void;
}

export interface QuotePollerOptions {
  env: PollingEnv;
  getSettings(): PollingSettings;
  getInstrumentIds(): string[];
  refresh(): Promise<boolean>;
  getLatestQuoteAt(ids: string[]): number | null;
  onStateChange(state: PollingState): void;
  stallMs?: number;
}

export class QuotePoller {
  private timer: TimerHandle | null = null;
  private started = false;
  private inFlight = false;
  private pendingImmediate: { ignoreSession: boolean } | null = null;
  private activity: MarketActivityState = createMarketActivityState();
  private lastSignature = "";
  private lastState: PollingState | null = null;
  private consecutiveFailures = 0;

  constructor(private readonly options: QuotePollerOptions) {}

  start(): void {
    if (this.started) return;
    this.started = true;
    this.plan();
  }

  stop(): void {
    this.started = false;
    this.pendingImmediate = null;
    this.clearTimer();
    this.activity = createMarketActivityState();
    this.consecutiveFailures = 0;
  }

  onVisibilityChange(): void {
    if (!this.started) return;
    if (this.options.env.isVisible()) {
      this.activity = createMarketActivityState();
      this.plan({ immediate: true, ignoreSession: true });
    } else {
      this.clearTimer();
      this.activity = createMarketActivityState();
      this.publish();
    }
  }

  onStoreChange(): void {
    if (!this.started) return;
    const { settings, ids } = this.snapshot();
    if (this.signature(settings, ids) !== this.lastSignature) {
      this.plan();
    }
  }

  private snapshot(): { settings: PollingSettings; ids: string[] } {
    const settings = normalizePolling(this.options.getSettings());
    const ids = [...new Set(this.options.getInstrumentIds())];
    return { settings, ids };
  }

  private signature(settings: PollingSettings, ids: string[]): string {
    return `${settings.enabled}|${settings.intervalMs}|${ids.join(",")}`;
  }

  private clearTimer(): void {
    if (this.timer === null) return;
    this.options.env.clearTimeout(this.timer);
    this.timer = null;
  }

  private plan(options: { immediate?: boolean; ignoreSession?: boolean } = {}): void {
    if (!this.started) return;
    this.clearTimer();
    const env = this.options.env;
    const { settings, ids } = this.snapshot();
    this.lastSignature = this.signature(settings, ids);

    if (!env.isVisible()) {
      this.activity = createMarketActivityState();
      this.publish();
      return;
    }
    if (!settings.enabled || ids.length === 0) {
      this.activity = createMarketActivityState();
      this.publish();
      return;
    }
    if (options.immediate) {
      void this.pollOnce({ ignoreSession: options.ignoreSession ?? false });
      this.publish();
      return;
    }
    const now = env.now();
    if (!isMarketOpen(now)) {
      this.activity = createMarketActivityState();
      this.publish();
      const wait = Math.max(1000, nextMarketOpen(now) - now);
      this.timer = env.setTimeout(() => {
        this.timer = null;
        this.plan();
      }, wait);
      return;
    }
    this.publish();
    const delay = backoffIntervalMs(
      settings.intervalMs,
      this.consecutiveFailures,
    );
    this.timer = env.setTimeout(() => {
      this.timer = null;
      void this.pollOnce();
    }, delay);
  }

  private async pollOnce(options: { ignoreSession?: boolean } = {}): Promise<void> {
    if (!this.started) return;
    const env = this.options.env;
    if (!env.isVisible()) {
      this.plan();
      return;
    }
    const { settings, ids } = this.snapshot();
    if (!settings.enabled || ids.length === 0) {
      this.plan();
      return;
    }
    if (!options.ignoreSession && !isMarketOpen(env.now())) {
      this.plan();
      return;
    }
    if (this.inFlight) {
      if (options.ignoreSession) {
        this.pendingImmediate = { ignoreSession: true };
      }
      return;
    }

    this.inFlight = true;
    let success = false;
    try {
      success = await this.options.refresh();
    } catch {
      success = false;
    } finally {
      this.inFlight = false;
    }
    if (!this.started) return;
    this.consecutiveFailures = success ? 0 : this.consecutiveFailures + 1;

    const after = env.now();
    if (success && env.isVisible() && isMarketOpen(after)) {
      const quoteAt = this.options.getLatestQuoteAt(ids);
      this.activity = updateMarketActivity(
        this.activity,
        { nowMs: after, quoteAt },
        this.options.stallMs,
      );
    }
    if (this.pendingImmediate) {
      const pending = this.pendingImmediate;
      this.pendingImmediate = null;
      this.plan({ immediate: true, ignoreSession: pending.ignoreSession });
      return;
    }
    this.plan();
  }

  private publish(): void {
    const env = this.options.env;
    const { settings, ids } = this.snapshot();
    const now = env.now();
    const open = isMarketOpen(now);
    let status: PollingStatus;
    let maybeClosed = false;
    if (!settings.enabled || ids.length === 0) {
      status = "paused";
    } else if (!open) {
      status = "closed";
    } else if (!env.isVisible()) {
      status = "paused";
    } else if (this.activity.lastQuoteAt === null) {
      status = "checking";
    } else if (this.activity.maybeClosed) {
      status = "maybe-closed";
      maybeClosed = true;
    } else {
      status = "trading";
    }
    this.emitState({ status, maybeClosed });
  }

  private emitState(state: PollingState): void {
    if (
      this.lastState &&
      this.lastState.status === state.status &&
      this.lastState.maybeClosed === state.maybeClosed
    ) {
      return;
    }
    this.lastState = state;
    this.options.onStateChange(state);
  }
}
