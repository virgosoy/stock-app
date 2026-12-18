import type { GistSettings } from "../domain/types";
import {
  AUTO_DEBOUNCE_MS,
  DebouncedScheduler,
  type DebouncedSchedulerOptions,
  type SchedulerEnv,
  type TimerHandle,
} from "../domain/scheduler";

export const GIST_AUTO_DEBOUNCE_MS = AUTO_DEBOUNCE_MS;

export type { TimerHandle };
export type GistSchedulerEnv = SchedulerEnv;
export type GistBackupSchedulerOptions = DebouncedSchedulerOptions<GistSettings>;

export class GistBackupScheduler extends DebouncedScheduler<GistSettings> {}
