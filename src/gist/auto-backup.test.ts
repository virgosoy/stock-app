import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import {
  GIST_AUTO_DEBOUNCE_MS,
  GistBackupScheduler,
  type GistSchedulerEnv,
} from "./auto-backup";
import type { GistSettings } from "../domain/types";

interface Harness {
  settings: GistSettings;
  runBackup: Mock<() => Promise<void>>;
  env: GistSchedulerEnv;
  scheduler: GistBackupScheduler;
}

function createHarness(settings: GistSettings): Harness {
  const harness: Harness = {
    settings,
    runBackup: vi.fn(async () => undefined) as Mock<() => Promise<void>>,
    env: {
      setTimeout: (callback, ms) => setTimeout(callback, ms),
      clearTimeout: (handle) => clearTimeout(handle),
    },
    scheduler: undefined as unknown as GistBackupScheduler,
  };
  harness.scheduler = new GistBackupScheduler({
    env: harness.env,
    getSettings: () => harness.settings,
    runBackup: () => harness.runBackup(),
  });
  return harness;
}

const enabled: GistSettings = { enabled: true, token: "ghp_testtoken1234567890" };

async function advance(ms: number): Promise<void> {
  await vi.advanceTimersByTimeAsync(ms);
}

describe("GistBackupScheduler", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("waits 60 seconds after data changes before pushing", async () => {
    const h = createHarness(enabled);
    h.scheduler.start();
    h.scheduler.onDataChange();
    await advance(GIST_AUTO_DEBOUNCE_MS - 1);
    expect(h.runBackup).not.toHaveBeenCalled();
    await advance(1);
    expect(h.runBackup).toHaveBeenCalledTimes(1);
  });

  it("resets the debounce timer on each data change", async () => {
    const h = createHarness(enabled);
    h.scheduler.start();
    h.scheduler.onDataChange();
    await advance(40_000);
    h.scheduler.onDataChange();
    await advance(40_000);
    expect(h.runBackup).not.toHaveBeenCalled();
    await advance(20_000);
    expect(h.runBackup).toHaveBeenCalledTimes(1);
  });

  it("does nothing when disabled or token is missing", async () => {
    const disabled = createHarness({ enabled: false, token: "ghp_testtoken1234567890" });
    disabled.scheduler.start();
    disabled.scheduler.onDataChange();
    await advance(GIST_AUTO_DEBOUNCE_MS * 2);
    expect(disabled.runBackup).not.toHaveBeenCalled();

    const noToken = createHarness({ enabled: true, token: "  " });
    noToken.scheduler.start();
    noToken.scheduler.onDataChange();
    await advance(GIST_AUTO_DEBOUNCE_MS * 2);
    expect(noToken.runBackup).not.toHaveBeenCalled();
  });

  it("clears a pending timer when auto backup is disabled", async () => {
    const h = createHarness(enabled);
    h.scheduler.start();
    h.scheduler.onDataChange();
    h.settings = { enabled: false, token: enabled.token };
    h.scheduler.onSettingsChange();
    await advance(GIST_AUTO_DEBOUNCE_MS * 2);
    expect(h.runBackup).not.toHaveBeenCalled();
  });

  it("backs up immediately on manual request and cancels the pending timer", async () => {
    const h = createHarness(enabled);
    h.scheduler.start();
    h.scheduler.onDataChange();
    await h.scheduler.backupNow();
    expect(h.runBackup).toHaveBeenCalledTimes(1);
    await advance(GIST_AUTO_DEBOUNCE_MS * 2);
    expect(h.runBackup).toHaveBeenCalledTimes(1);
  });

  it("schedules another push when data changes during an in-flight backup", async () => {
    let resolveFirst: () => void = () => undefined;
    const h = createHarness(enabled);
    h.runBackup
      .mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            resolveFirst = resolve;
          }),
      )
      .mockResolvedValue(undefined);
    h.scheduler.start();
    h.scheduler.onDataChange();
    await advance(GIST_AUTO_DEBOUNCE_MS);
    expect(h.runBackup).toHaveBeenCalledTimes(1);
    h.scheduler.onDataChange();
    await advance(GIST_AUTO_DEBOUNCE_MS);
    expect(h.runBackup).toHaveBeenCalledTimes(1);
    resolveFirst();
    await vi.advanceTimersByTimeAsync(0);
    await advance(GIST_AUTO_DEBOUNCE_MS);
    expect(h.runBackup).toHaveBeenCalledTimes(2);
  });

  it("waits for an in-flight push before running a manual backup", async () => {
    let resolveFirst: () => void = () => undefined;
    const h = createHarness(enabled);
    h.runBackup
      .mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            resolveFirst = resolve;
          }),
      )
      .mockResolvedValue(undefined);
    h.scheduler.start();
    h.scheduler.onDataChange();
    await advance(GIST_AUTO_DEBOUNCE_MS);
    const manual = h.scheduler.backupNow();
    expect(h.runBackup).toHaveBeenCalledTimes(1);
    resolveFirst();
    await manual;
    expect(h.runBackup).toHaveBeenCalledTimes(2);
  });

  it("swallows push failures so local use is unaffected", async () => {
    const h = createHarness(enabled);
    h.runBackup.mockRejectedValue(new Error("network down"));
    h.scheduler.start();
    h.scheduler.onDataChange();
    await expect(advance(GIST_AUTO_DEBOUNCE_MS)).resolves.toBeUndefined();
    expect(h.runBackup).toHaveBeenCalledTimes(1);
    await expect(h.scheduler.backupNow()).resolves.toBeUndefined();
  });

  it("stops scheduling after stop()", async () => {
    const h = createHarness(enabled);
    h.scheduler.start();
    h.scheduler.onDataChange();
    h.scheduler.stop();
    await advance(GIST_AUTO_DEBOUNCE_MS * 2);
    expect(h.runBackup).not.toHaveBeenCalled();
  });
});
