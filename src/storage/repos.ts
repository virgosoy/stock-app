import type {
  AppData,
  FeePreset,
  Instrument,
  OpeningPosition,
  PollingSettings,
  Trade,
  WatchlistItem,
} from "../domain/types";
import { DEFAULT_FEE_PARAMS, DEFAULT_POLLING } from "../domain/types";
import {
  clearStore,
  deleteOne,
  getAll,
  getOne,
  putOne,
  type SettingsRow,
} from "./db";

const FEE_PRESETS_KEY = "feePresets";
const POLLING_KEY = "polling";

export function defaultFeePreset(): FeePreset {
  return {
    id: "default",
    name: "默认",
    minCommissionCent: DEFAULT_FEE_PARAMS.minCommissionCent,
    commissionPpm: DEFAULT_FEE_PARAMS.commissionPpm,
    stampDutyPpm: DEFAULT_FEE_PARAMS.stampDutyPpm,
    isDefault: true,
  };
}

export interface InstrumentsPayload {
  source: string;
  generatedAt: string;
  count: number;
  instruments: Instrument[];
}

export async function loadInstruments(): Promise<InstrumentsPayload> {
  const response = await fetch(
    `${import.meta.env.BASE_URL}data/instruments.json`,
    { cache: "no-cache" },
  );
  if (!response.ok) {
    throw new Error(`代码表加载失败：HTTP ${response.status}`);
  }
  const payload = (await response.json()) as InstrumentsPayload;
  if (!Array.isArray(payload.instruments)) {
    throw new Error("代码表格式不正确");
  }
  return payload;
}

export async function loadAppData(db: IDBDatabase): Promise<AppData> {
  const [trades, openingPositions, watchlist, settings] = await Promise.all([
    getAll<Trade>(db, "trades"),
    getAll<OpeningPosition>(db, "openingPositions"),
    getAll<WatchlistItem>(db, "watchlist"),
    getAll<SettingsRow>(db, "settings"),
  ]);

  const settingsMap = new Map(settings.map((row) => [row.key, row.value]));
  const storedPresets = settingsMap.get(FEE_PRESETS_KEY);
  const feePresets = Array.isArray(storedPresets)
    ? (storedPresets as FeePreset[])
    : [defaultFeePreset()];
  const polling =
    (settingsMap.get(POLLING_KEY) as PollingSettings | undefined) ??
    DEFAULT_POLLING;

  if (!Array.isArray(storedPresets)) {
    await saveFeePresets(db, feePresets);
  }
  if (!settingsMap.has(POLLING_KEY)) {
    await savePolling(db, polling);
  }

  return { trades, openingPositions, watchlist, feePresets, polling };
}

export async function saveTrade(db: IDBDatabase, trade: Trade): Promise<void> {
  await putOne(db, "trades", trade);
}

export async function deleteTradeRecord(
  db: IDBDatabase,
  id: string,
): Promise<void> {
  await deleteOne(db, "trades", id);
}

export async function saveOpening(
  db: IDBDatabase,
  opening: OpeningPosition,
): Promise<void> {
  await putOne(db, "openingPositions", opening);
}

export async function deleteOpeningRecord(
  db: IDBDatabase,
  id: string,
): Promise<void> {
  await deleteOne(db, "openingPositions", id);
}

export async function saveWatchlist(
  db: IDBDatabase,
  item: WatchlistItem,
): Promise<void> {
  await putOne(db, "watchlist", item);
}

export async function deleteWatchlist(
  db: IDBDatabase,
  instrumentId: string,
): Promise<void> {
  await deleteOne(db, "watchlist", instrumentId);
}

export async function saveFeePresets(
  db: IDBDatabase,
  presets: FeePreset[],
): Promise<void> {
  await putOne(db, "settings", { key: FEE_PRESETS_KEY, value: presets });
}

export async function savePolling(
  db: IDBDatabase,
  polling: PollingSettings,
): Promise<void> {
  await putOne(db, "settings", { key: POLLING_KEY, value: polling });
}

export async function loadMetaValue<T>(
  db: IDBDatabase,
  key: string,
): Promise<T | undefined> {
  const row = await getOne<{ key: string; value: T }>(db, "meta", key);
  return row?.value;
}

export async function saveMetaValue(
  db: IDBDatabase,
  key: string,
  value: unknown,
): Promise<void> {
  await putOne(db, "meta", { key, value });
}

export async function clearAllData(db: IDBDatabase): Promise<void> {
  await Promise.all([
    clearStore(db, "trades"),
    clearStore(db, "openingPositions"),
    clearStore(db, "watchlist"),
    clearStore(db, "mirrorIds"),
  ]);
}
