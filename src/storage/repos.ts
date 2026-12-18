import type {
  AppData,
  FeePreset,
  GistSettings,
  Instrument,
  OpeningPosition,
  PollingSettings,
  TencentSettings,
  Trade,
  WatchlistItem,
} from "../domain/types";
import { DEFAULT_FEE_PARAMS, DEFAULT_POLLING } from "../domain/types";
import { GIST_SETTINGS_KEY, normalizeGistSettings } from "../domain/gist";
import {
  TENCENT_SETTINGS_KEY,
  normalizeTencentSettings,
} from "../domain/tencent";
import {
  clearStore,
  deleteOne,
  getAll,
  getOne,
  putOne,
  type MirrorIdRow,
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

export async function loadGistSettings(
  db: IDBDatabase,
): Promise<GistSettings> {
  const row = await getOne<SettingsRow>(db, "settings", GIST_SETTINGS_KEY);
  return normalizeGistSettings(row?.value);
}

export async function saveGistSettings(
  db: IDBDatabase,
  settings: GistSettings,
): Promise<void> {
  await putOne(db, "settings", {
    key: GIST_SETTINGS_KEY,
    value: normalizeGistSettings(settings),
  });
}

export async function loadTencentSettings(
  db: IDBDatabase,
): Promise<TencentSettings> {
  const row = await getOne<SettingsRow>(db, "settings", TENCENT_SETTINGS_KEY);
  return normalizeTencentSettings(row?.value);
}

export async function saveTencentSettings(
  db: IDBDatabase,
  settings: TencentSettings,
): Promise<void> {
  await putOne(db, "settings", {
    key: TENCENT_SETTINGS_KEY,
    value: normalizeTencentSettings(settings),
  });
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

export async function loadMirrorIds(
  db: IDBDatabase,
): Promise<Map<string, string>> {
  const rows = await getAll<MirrorIdRow>(db, "mirrorIds");
  return new Map(rows.map((row) => [row.entityId, row.remoteRecordId]));
}

export async function getMirrorId(
  db: IDBDatabase,
  entityId: string,
): Promise<string | undefined> {
  const row = await getOne<MirrorIdRow>(db, "mirrorIds", entityId);
  return row?.remoteRecordId;
}

export async function saveMirrorId(
  db: IDBDatabase,
  entityId: string,
  remoteRecordId: string,
): Promise<void> {
  await putOne(db, "mirrorIds", { entityId, remoteRecordId });
}

export async function deleteMirrorId(
  db: IDBDatabase,
  entityId: string,
): Promise<void> {
  await deleteOne(db, "mirrorIds", entityId);
}

/** 从镜像恢复：整体替换本地交易与期初持仓，并重建镜像记录 ID 映射。 */
export async function replaceMirrorData(
  db: IDBDatabase,
  trades: Trade[],
  openingPositions: OpeningPosition[],
  mappings: Array<{ entityId: string; remoteRecordId: string }>,
): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(
      ["trades", "openingPositions", "mirrorIds"],
      "readwrite",
    );
    tx.objectStore("trades").clear();
    tx.objectStore("openingPositions").clear();
    tx.objectStore("mirrorIds").clear();
    for (const trade of trades) tx.objectStore("trades").put(trade);
    for (const opening of openingPositions) {
      tx.objectStore("openingPositions").put(opening);
    }
    for (const mapping of mappings) tx.objectStore("mirrorIds").put(mapping);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("恢复镜像数据失败"));
    tx.onabort = () => reject(tx.error ?? new Error("恢复镜像数据失败"));
  });
}

export async function replaceAllData(
  db: IDBDatabase,
  data: AppData,
): Promise<void> {
  const storeNames = [
    "trades",
    "openingPositions",
    "watchlist",
    "settings",
    "meta",
    "mirrorIds",
  ];
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(storeNames, "readwrite");
    for (const name of storeNames) {
      tx.objectStore(name).clear();
    }
    const trades = tx.objectStore("trades");
    for (const trade of data.trades) trades.put(trade);
    const openings = tx.objectStore("openingPositions");
    for (const opening of data.openingPositions) openings.put(opening);
    const watchlist = tx.objectStore("watchlist");
    for (const item of data.watchlist) watchlist.put(item);
    const settings = tx.objectStore("settings");
    settings.put({ key: FEE_PRESETS_KEY, value: data.feePresets });
    settings.put({ key: POLLING_KEY, value: data.polling });
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("恢复数据失败"));
    tx.onabort = () => reject(tx.error ?? new Error("恢复数据失败"));
  });
}

export async function clearAllData(db: IDBDatabase): Promise<void> {
  await Promise.all([
    clearStore(db, "trades"),
    clearStore(db, "openingPositions"),
    clearStore(db, "watchlist"),
    clearStore(db, "mirrorIds"),
  ]);
}
