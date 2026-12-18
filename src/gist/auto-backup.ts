import type { GistSettings } from "../domain/types";

export const GIST_AUTO_DEBOUNCE_MS = 60_000;

export type TimerHandle = ReturnType<typeof setTimeout> | number;

export interface GistSchedulerEnv {
  setTimeout(callback: () => void, ms: number): TimerHandle;
  clearTimeout(handle: TimerHandle): void;
}

export interface GistBackupSchedulerOptions {
  env: GistSchedulerEnv;
  getSettings(): GistSettings;
  runBackup(): Promise<unknown>;
  debounceMs?: number;
}

/**
 * 数据变更后 debounce 60 秒自动推送 Gist；手动「立即备份」跳过 debounce。
 * 推送串行执行；失败由 runBackup 内部记录，不影响本地使用。
 */
export class GistBackupScheduler {
  private timer: TimerHandle | null = null;
  private started = false;
  private inFlight: Promise<void> | null = null;
  private changedDuringFlight = false;
  private readonly debounceMs: number;

  constructor(private readonly options: GistBackupSchedulerOptions) {
    this.debounceMs = options.debounceMs ?? GIST_AUTO_DEBOUNCE_MS;
  }

  start(): void {
    this.started = true;
  }

  stop(): void {
    this.started = false;
    this.changedDuringFlight = false;
    this.clearTimer();
  }

  onSettingsChange(): void {
    if (!this.started) return;
    if (!this.canAuto()) this.clearTimer();
  }

  onDataChange(): void {
    this.requestAuto(false);
  }

  async backupNow(): Promise<void> {
    this.clearTimer();
    while (this.inFlight) {
      try {
        await this.inFlight;
      } catch {
        // 上一次失败已由 runBackup 记录，继续执行本次手动备份。
      }
    }
    this.clearTimer();
    await this.execute();
  }

  private canAuto(): boolean {
    const settings = this.options.getSettings();
    return Boolean(settings.enabled && settings.token?.trim());
  }

  private clearTimer(): void {
    if (this.timer === null) return;
    this.options.env.clearTimeout(this.timer);
    this.timer = null;
  }

  private schedule(): void {
    this.clearTimer();
    this.timer = this.options.env.setTimeout(() => {
      this.timer = null;
      this.requestAuto(true);
    }, this.debounceMs);
  }

  private requestAuto(executeNow: boolean): void {
    if (!this.started) return;
    if (!this.canAuto()) {
      this.clearTimer();
      return;
    }
    if (this.inFlight) {
      this.changedDuringFlight = true;
      return;
    }
    if (executeNow) void this.execute();
    else this.schedule();
  }

  private execute(): Promise<void> {
    const run = Promise.resolve()
      .then(() => this.options.runBackup())
      .then(
        () => undefined,
        () => undefined,
      )
      .finally(() => {
        if (this.inFlight === run) this.inFlight = null;
        if (this.changedDuringFlight) {
          this.changedDuringFlight = false;
          if (this.started && this.canAuto()) this.schedule();
        }
      });
    this.inFlight = run;
    return run;
  }
}
