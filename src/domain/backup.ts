import type {
  AppData,
  FeePreset,
  Instrument,
  OpeningPosition,
  PollingSettings,
  Side,
  Trade,
  WatchlistItem,
} from "./types";
import { DEFAULT_POLLING } from "./types";
import {
  formatMilli,
  formatPrice,
  formatRatePercent,
  formatYuan2,
  parseRateToPpm,
  roundDiv,
} from "./money";
import { normalizePolling } from "./polling";
import { sha256Hex } from "./sha256";

export const BACKUP_APP = "stock-app";
export const BACKUP_FORMAT_VERSION = 1;
export const APP_VERSION: string = __APP_VERSION__;
export const MAX_PRECISION_WARNINGS = 20;

export interface BackupTrade {
  id: string;
  instrumentId: string;
  side: Side;
  tradedAt: number;
  price: string;
  quantity: number;
  minCommission: string;
  commissionRate: string;
  stampDutyRate: string;
  account: string;
  rationale: string;
  tags: string[];
  note: string;
  createdAt: number;
  updatedAt: number;
}

export interface BackupOpening {
  id: string;
  instrumentId: string;
  effectiveAt: number;
  quantity: number;
  cost: string;
  note: string;
  createdAt: number;
  updatedAt: number;
}

export interface BackupFeePreset {
  id: string;
  name: string;
  minCommission: string;
  commissionRate: string;
  stampDutyRate: string;
  isDefault: boolean;
}

export interface BackupData {
  trades: BackupTrade[];
  openingPositions: BackupOpening[];
  watchlist: WatchlistItem[];
  feePresets: BackupFeePreset[];
  polling: PollingSettings;
}

export interface BackupFile {
  app: typeof BACKUP_APP;
  formatVersion: typeof BACKUP_FORMAT_VERSION;
  appVersion: string;
  exportedAt: number;
  checksum: string;
  data: BackupData;
}

export interface BackupSummary {
  trades: number;
  openingPositions: number;
  watchlist: number;
  feePresets: number;
  earliestTradeAt: number | null;
  latestTradeAt: number | null;
  exportedAt: number;
  appVersion: string;
}

export interface ParsedBackup {
  data: AppData;
  summary: BackupSummary;
  /** 前 20 条价格精度警告。 */
  warnings: string[];
  /** 警告总数（含未列出的）。 */
  warningTotal: number;
}

function canonicalize(value: unknown): string {
  if (value === null || value === undefined) return "null";
  if (typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalize(item)).join(",")}]`;
  }
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record)
    .filter((key) => record[key] !== undefined)
    .sort();
  return `{${keys
    .map((key) => `${JSON.stringify(key)}:${canonicalize(record[key])}`)
    .join(",")}}`;
}

/** 对 data 的规范化 JSON（键排序）计算 SHA-256。 */
export function computeBackupChecksum(data: unknown): string {
  return `sha256:${sha256Hex(canonicalize(data))}`;
}

function instrumentMapFor(instruments: Iterable<Instrument>): Map<string, Instrument> {
  return new Map(
    Array.from(instruments, (instrument) => [instrument.id, instrument]),
  );
}

export function buildBackup(
  data: AppData,
  instruments: Iterable<Instrument>,
  exportedAt = Date.now(),
): BackupFile {
  const instrumentMap = instrumentMapFor(instruments);
  const priceDecimalsOf = (instrumentId: string): 2 | 3 =>
    instrumentMap.get(instrumentId)?.priceDecimals ?? 3;

  const trades: BackupTrade[] = [...data.trades]
    .sort(
      (a, b) =>
        a.tradedAt - b.tradedAt ||
        a.createdAt - b.createdAt ||
        a.id.localeCompare(b.id),
    )
    .map((trade) => ({
      id: trade.id,
      instrumentId: trade.instrumentId,
      side: trade.side,
      tradedAt: trade.tradedAt,
      price: formatPrice(trade.priceMilli, priceDecimalsOf(trade.instrumentId)),
      quantity: trade.quantity,
      minCommission: formatYuan2(trade.minCommissionCent * 10),
      commissionRate: formatRatePercent(trade.commissionPpm),
      stampDutyRate: formatRatePercent(trade.stampDutyPpm),
      account: trade.account ?? "",
      rationale: trade.rationale ?? "",
      tags: [...trade.tags],
      note: trade.note ?? "",
      createdAt: trade.createdAt,
      updatedAt: trade.updatedAt,
    }));

  const openingPositions: BackupOpening[] = [...data.openingPositions]
    .sort(
      (a, b) =>
        a.effectiveAt - b.effectiveAt ||
        a.instrumentId.localeCompare(b.instrumentId) ||
        a.id.localeCompare(b.id),
    )
    .map((opening) => ({
      id: opening.id,
      instrumentId: opening.instrumentId,
      effectiveAt: opening.effectiveAt,
      quantity: opening.quantity,
      // 期初持仓总成本内部可精确到 milli；整分时保持 2 位小数，否则保留 3 位以免丢失。
      cost:
        opening.costMilli % 10 === 0
          ? formatYuan2(opening.costMilli)
          : formatMilli(opening.costMilli, 3),
      note: opening.note ?? "",
      createdAt: opening.createdAt,
      updatedAt: opening.updatedAt,
    }));

  const watchlist: WatchlistItem[] = [...data.watchlist]
    .sort(
      (a, b) =>
        a.sortOrder - b.sortOrder ||
        a.instrumentId.localeCompare(b.instrumentId),
    )
    .map((item) => ({
      instrumentId: item.instrumentId,
      addedAt: item.addedAt,
      sortOrder: item.sortOrder,
    }));

  const feePresets: BackupFeePreset[] = data.feePresets.map((preset) => ({
    id: preset.id,
    name: preset.name,
    minCommission: formatYuan2(preset.minCommissionCent * 10),
    commissionRate: formatRatePercent(preset.commissionPpm),
    stampDutyRate: formatRatePercent(preset.stampDutyPpm),
    isDefault: preset.isDefault,
  }));

  const polling: PollingSettings = {
    enabled: data.polling.enabled,
    intervalMs: data.polling.intervalMs,
  };

  const backupData: BackupData = {
    trades,
    openingPositions,
    watchlist,
    feePresets,
    polling,
  };

  return {
    app: BACKUP_APP,
    formatVersion: BACKUP_FORMAT_VERSION,
    appVersion: APP_VERSION,
    exportedAt,
    checksum: computeBackupChecksum(backupData),
    data: backupData,
  };
}

export function buildBackupJson(
  data: AppData,
  instruments: Iterable<Instrument>,
  exportedAt = Date.now(),
): string {
  return JSON.stringify(buildBackup(data, instruments, exportedAt), null, 2);
}

function fail(message: string): never {
  throw new Error(message);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function requireString(value: unknown, label: string): string {
  if (typeof value !== "string" || value.trim() === "") {
    fail(`${label}缺失或格式不正确`);
  }
  return value;
}

function optionalText(value: unknown, label: string): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "string") fail(`${label}格式不正确`);
  return value === "" ? undefined : value;
}

function requireTime(value: unknown, label: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    fail(`${label}格式不正确`);
  }
  return value;
}

function optionalTime(value: unknown, fallback: number, label: string): number {
  if (value === undefined || value === null) return fallback;
  return requireTime(value, label);
}

function requirePositiveInt(value: unknown, label: string): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value <= 0) {
    fail(`${label}必须为正整数`);
  }
  return value;
}

function requireStringArray(value: unknown, label: string): string[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.some((item) => typeof item !== "string")) {
    fail(`${label}格式不正确`);
  }
  return [...value];
}

interface ParsedYuan {
  milli: number;
  rounded: boolean;
  original: string;
}

function toPlainDecimal(input: unknown, label: string): string {
  if (typeof input === "number") {
    if (!Number.isFinite(input)) fail(`${label}格式不正确`);
    if (input < 0) fail(`${label}不能为负`);
    let text = String(input);
    if (text.includes("e") || text.includes("E")) {
      text = input.toFixed(9).replace(/\.?0+$/, "");
      if (!text) text = "0";
    }
    return text;
  }
  if (typeof input === "string") {
    const text = input.trim();
    if (text.startsWith("-")) fail(`${label}不能为负`);
    return text;
  }
  fail(`${label}格式不正确`);
}

/** 把元金额按目标小数位四舍五入到 milli，并报告是否发生舍入。 */
function parseYuanWithRounding(
  input: unknown,
  decimals: 2 | 3,
  label: string,
): ParsedYuan {
  const original =
    typeof input === "string" ? input.trim() : String(input);
  const text = toPlainDecimal(input, label);
  if (!/^\d+(\.\d+)?$/.test(text)) fail(`${label}格式不正确`);
  const [whole, frac = ""] = text.split(".");
  const kept = frac.slice(0, decimals).padEnd(decimals, "0");
  let scaled = Number(`${whole}${kept}`);
  if (!Number.isSafeInteger(scaled)) fail(`${label}超出范围`);
  const remainder = frac.slice(decimals);
  const rounded = /[1-9]/.test(remainder);
  if (remainder.length > 0 && remainder[0] >= "5") scaled += 1;
  const milli = scaled * 10 ** (3 - decimals);
  if (!Number.isSafeInteger(milli)) fail(`${label}超出范围`);
  return { milli, rounded, original };
}

function parseRatePpm(input: unknown, label: string): number {
  if (typeof input !== "string" && typeof input !== "number") {
    fail(`${label}格式不正确`);
  }
  try {
    const ppm = parseRateToPpm(input);
    if (!Number.isSafeInteger(ppm) || ppm < 0) fail(`${label}超出范围`);
    return ppm;
  } catch {
    fail(`${label}格式不正确`);
  }
}

export function parseBackupJson(
  text: string,
  instruments: Iterable<Instrument>,
): ParsedBackup {
  let root: unknown;
  try {
    root = JSON.parse(text);
  } catch {
    fail("备份文件不是有效的 JSON");
  }
  if (!isRecord(root)) fail("备份文件结构不正确");
  if (root.app !== BACKUP_APP) fail("不是 stock-app 的备份文件");
  if (root.formatVersion !== BACKUP_FORMAT_VERSION) {
    fail(
      `不支持的备份格式版本：${String(root.formatVersion)}（仅支持 ${BACKUP_FORMAT_VERSION}）`,
    );
  }
  if (typeof root.checksum !== "string" || root.checksum.trim() === "") {
    fail("备份文件缺少校验和");
  }
  const expectedChecksum = computeBackupChecksum(root.data);
  if (root.checksum !== expectedChecksum) {
    fail("校验和不匹配，备份文件可能已损坏或被修改");
  }
  if (!isRecord(root.data)) fail("备份数据格式不正确");
  const rawData = root.data;
  if (!Array.isArray(rawData.trades)) fail("备份数据缺少交易列表");
  if (!Array.isArray(rawData.openingPositions)) {
    fail("备份数据缺少期初持仓列表");
  }
  if (!Array.isArray(rawData.watchlist)) fail("备份数据缺少自选列表");
  if (!Array.isArray(rawData.feePresets)) fail("备份数据缺少费用预设列表");

  const instrumentMap = instrumentMapFor(instruments);
  const warnings: string[] = [];
  let warningTotal = 0;
  function addWarning(message: string): void {
    warningTotal += 1;
    if (warnings.length < MAX_PRECISION_WARNINGS) warnings.push(message);
  }

  const trades: Trade[] = [];
  const tradeIds = new Set<string>();
  rawData.trades.forEach((raw, index) => {
    const label = `第 ${index + 1} 条交易`;
    if (!isRecord(raw)) fail(`${label}格式不正确`);
    const id = requireString(raw.id, `${label}的 id`);
    if (tradeIds.has(id)) fail(`交易 id 重复：${id}`);
    tradeIds.add(id);
    const instrumentId = requireString(raw.instrumentId, `${label}的 instrumentId`);
    const instrument = instrumentMap.get(instrumentId);
    if (instrument?.kind === "index") {
      fail(`指数不能记交易：${instrumentId}`);
    }
    if (raw.side !== "buy" && raw.side !== "sell") {
      fail(`${label}的方向不正确`);
    }
    const side = raw.side;
    const tradedAt = requireTime(raw.tradedAt, `${label}的 tradedAt`);
    const priceDecimals = instrument?.priceDecimals ?? 3;
    const price = parseYuanWithRounding(raw.price, priceDecimals, `${label}的价格`);
    if (price.milli <= 0) fail(`${label}的价格必须大于 0`);
    if (price.rounded) {
      addWarning(
        `${instrumentId} 的交易价格 ${price.original} 超出 ${priceDecimals} 位小数精度，已四舍五入为 ${formatPrice(price.milli, priceDecimals)}`,
      );
    }
    const quantity = requirePositiveInt(raw.quantity, `${label}的数量`);
    const minCommission = parseYuanWithRounding(
      raw.minCommission,
      3,
      `${label}的最低佣金`,
    );
    trades.push({
      id,
      instrumentId,
      side,
      tradedAt,
      priceMilli: price.milli,
      quantity,
      minCommissionCent: roundDiv(minCommission.milli, 10),
      commissionPpm: parseRatePpm(raw.commissionRate, `${label}的佣金费率`),
      stampDutyPpm: parseRatePpm(raw.stampDutyRate, `${label}的印花税费率`),
      account: optionalText(raw.account, `${label}的账户`),
      rationale: optionalText(raw.rationale, `${label}的理由`),
      tags: requireStringArray(raw.tags, `${label}的标签`),
      note: optionalText(raw.note, `${label}的备注`),
      createdAt: optionalTime(raw.createdAt, tradedAt, `${label}的 createdAt`),
      updatedAt: optionalTime(raw.updatedAt, tradedAt, `${label}的 updatedAt`),
      syncState: "local",
    });
  });

  const openingPositions: OpeningPosition[] = [];
  const openingIds = new Set<string>();
  rawData.openingPositions.forEach((raw, index) => {
    const label = `第 ${index + 1} 条期初持仓`;
    if (!isRecord(raw)) fail(`${label}格式不正确`);
    const id = requireString(raw.id, `${label}的 id`);
    if (openingIds.has(id)) fail(`期初持仓 id 重复：${id}`);
    openingIds.add(id);
    const instrumentId = requireString(raw.instrumentId, `${label}的 instrumentId`);
    const instrument = instrumentMap.get(instrumentId);
    if (instrument?.kind === "index") {
      fail(`指数不能设期初持仓：${instrumentId}`);
    }
    const effectiveAt = requireTime(raw.effectiveAt, `${label}的生效时间`);
    const quantity = requirePositiveInt(raw.quantity, `${label}的数量`);
    const cost = parseYuanWithRounding(raw.cost, 3, `${label}的总成本`);
    openingPositions.push({
      id,
      instrumentId,
      effectiveAt,
      quantity,
      costMilli: cost.milli,
      note: optionalText(raw.note, `${label}的备注`),
      createdAt: optionalTime(raw.createdAt, effectiveAt, `${label}的 createdAt`),
      updatedAt: optionalTime(raw.updatedAt, effectiveAt, `${label}的 updatedAt`),
      syncState: "local",
    });
  });

  const watchlist: WatchlistItem[] = [];
  const watchlistIds = new Set<string>();
  rawData.watchlist.forEach((raw, index) => {
    const label = `第 ${index + 1} 条自选`;
    if (!isRecord(raw)) fail(`${label}格式不正确`);
    const instrumentId = requireString(raw.instrumentId, `${label}的 instrumentId`);
    if (watchlistIds.has(instrumentId)) fail(`自选标的重复：${instrumentId}`);
    watchlistIds.add(instrumentId);
    watchlist.push({
      instrumentId,
      addedAt: optionalTime(raw.addedAt, 0, `${label}的 addedAt`),
      sortOrder:
        typeof raw.sortOrder === "number" && Number.isFinite(raw.sortOrder)
          ? raw.sortOrder
          : index,
    });
  });

  if (rawData.feePresets.length === 0) fail("费用预设不能为空");
  const feePresets: FeePreset[] = [];
  const presetIds = new Set<string>();
  rawData.feePresets.forEach((raw, index) => {
    const label = `第 ${index + 1} 条费用预设`;
    if (!isRecord(raw)) fail(`${label}格式不正确`);
    const id = requireString(raw.id, `${label}的 id`);
    if (presetIds.has(id)) fail(`费用预设 id 重复：${id}`);
    presetIds.add(id);
    const name = requireString(raw.name, `${label}的名称`);
    const minCommission = parseYuanWithRounding(
      raw.minCommission,
      3,
      `${label}的最低佣金`,
    );
    feePresets.push({
      id,
      name,
      minCommissionCent: roundDiv(minCommission.milli, 10),
      commissionPpm: parseRatePpm(raw.commissionRate, `${label}的佣金费率`),
      stampDutyPpm: parseRatePpm(raw.stampDutyRate, `${label}的印花税费率`),
      isDefault: raw.isDefault === true,
    });
  });
  if (!feePresets.some((preset) => preset.isDefault)) {
    feePresets[0].isDefault = true;
  }

  let polling: PollingSettings = DEFAULT_POLLING;
  if (rawData.polling !== undefined && rawData.polling !== null) {
    if (!isRecord(rawData.polling)) fail("轮询设置格式不正确");
    polling = normalizePolling({
      enabled: rawData.polling.enabled !== false,
      intervalMs:
        typeof rawData.polling.intervalMs === "number"
          ? rawData.polling.intervalMs
          : DEFAULT_POLLING.intervalMs,
    });
  }

  let earliestTradeAt: number | null = null;
  let latestTradeAt: number | null = null;
  for (const trade of trades) {
    if (earliestTradeAt === null || trade.tradedAt < earliestTradeAt) {
      earliestTradeAt = trade.tradedAt;
    }
    if (latestTradeAt === null || trade.tradedAt > latestTradeAt) {
      latestTradeAt = trade.tradedAt;
    }
  }

  return {
    data: {
      trades,
      openingPositions,
      watchlist,
      feePresets,
      polling,
    },
    summary: {
      trades: trades.length,
      openingPositions: openingPositions.length,
      watchlist: watchlist.length,
      feePresets: feePresets.length,
      earliestTradeAt,
      latestTradeAt,
      exportedAt:
        typeof root.exportedAt === "number" && Number.isFinite(root.exportedAt)
          ? root.exportedAt
          : 0,
      appVersion: typeof root.appVersion === "string" ? root.appVersion : "",
    },
    warnings,
    warningTotal,
  };
}
