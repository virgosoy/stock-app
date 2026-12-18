import type { Instrument, OpeningPosition, Trade } from "../domain/types";
import { formatPrice, formatRatePercent } from "../domain/money";
import { tencentError } from "./errors";
import {
  TENCENT_TABLES,
  buildFieldValueEntry,
  numericValue,
  type TencentFieldSpec,
  type TencentTableSpec,
} from "./schema";

export type MirrorFieldValues = Array<Record<string, unknown>>;

export interface TencentRemoteRecord {
  recordId: string;
  values: Record<string, unknown>;
}

export interface MirrorMapping {
  entityId: string;
  remoteRecordId: string;
}

export interface MirrorParseResult<T> {
  records: T[];
  mappings: MirrorMapping[];
  warnings: string[];
  warningTotal: number;
}

export const MAX_MIRROR_WARNINGS = 20;

function specField(spec: TencentTableSpec, title: string): TencentFieldSpec {
  const field = spec.fields.find((item) => item.title === title);
  if (!field) throw new Error(`未知镜像列：${spec.name}.${title}`);
  return field;
}

function entry(
  spec: TencentTableSpec,
  title: string,
  value: string | number | boolean,
): Record<string, unknown> {
  const field = specField(spec, title);
  return buildFieldValueEntry(title, field.type, value);
}

export function tradeFieldValues(trade: Trade): MirrorFieldValues {
  const spec = TENCENT_TABLES.trades;
  return [
    entry(spec, "trade_id", trade.id),
    entry(spec, "instrument_id", trade.instrumentId),
    entry(spec, "side", trade.side),
    entry(spec, "traded_at", trade.tradedAt),
    entry(spec, "quantity", trade.quantity),
    entry(spec, "price", trade.priceMilli / 1000),
    entry(spec, "min_commission", trade.minCommissionCent / 100),
    entry(spec, "commission_ppm", trade.commissionPpm),
    entry(spec, "stamp_duty_ppm", trade.stampDutyPpm),
    entry(spec, "commission_rate", formatRatePercent(trade.commissionPpm)),
    entry(spec, "stamp_duty_rate", formatRatePercent(trade.stampDutyPpm)),
    entry(spec, "account", trade.account ?? ""),
    entry(spec, "rationale", trade.rationale ?? ""),
    entry(spec, "tags", trade.tags.join(",")),
    entry(spec, "note", trade.note ?? ""),
    entry(spec, "created_at", trade.createdAt),
    entry(spec, "updated_at", trade.updatedAt),
    entry(spec, "deleted", false),
  ];
}

export function openingFieldValues(opening: OpeningPosition): MirrorFieldValues {
  const spec = TENCENT_TABLES.openings;
  return [
    entry(spec, "opening_id", opening.id),
    entry(spec, "instrument_id", opening.instrumentId),
    entry(spec, "effective_at", opening.effectiveAt),
    entry(spec, "quantity", opening.quantity),
    entry(spec, "cost", opening.costMilli / 1000),
    entry(spec, "note", opening.note ?? ""),
    entry(spec, "created_at", opening.createdAt),
    entry(spec, "updated_at", opening.updatedAt),
    entry(spec, "deleted", false),
  ];
}

export function deletedFieldValues(): MirrorFieldValues {
  return [{ field: "deleted", bool_value: true }];
}

function invalid(detail: string): never {
  throw tencentError("mirror-data", detail);
}

function textOf(values: Record<string, unknown>, key: string): string {
  const value = values[key];
  if (value === undefined || value === null) return "";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  invalid(`列 ${key} 格式不正确`);
}

function optionalText(values: Record<string, unknown>, key: string): string | undefined {
  const text = textOf(values, key);
  return text === "" ? undefined : text;
}

function requiredText(
  values: Record<string, unknown>,
  key: string,
  label: string,
): string {
  const text = textOf(values, key).trim();
  if (!text) invalid(`${label}缺少 ${key}`);
  return text;
}

function numericField(
  values: Record<string, unknown>,
  key: string,
  label: string,
): number {
  const numeric = numericValue(values[key]);
  if (numeric === null) invalid(`${label}的 ${key} 缺失或不是数字`);
  return numeric;
}

function timeField(
  values: Record<string, unknown>,
  key: string,
  label: string,
): number {
  const raw = values[key];
  if (typeof raw === "number" && Number.isFinite(raw)) {
    return Math.trunc(raw);
  }
  if (typeof raw === "string") {
    const text = raw.trim();
    if (/^-?\d+$/.test(text)) {
      const numeric = Number(text);
      if (Number.isSafeInteger(numeric)) return numeric;
    }
    const parsed = Date.parse(text);
    if (Number.isFinite(parsed)) return parsed;
  }
  invalid(`${label}的 ${key} 时间格式不正确`);
}

function optionalTimeField(
  values: Record<string, unknown>,
  key: string,
  fallback: number,
  label: string,
): number {
  const raw = values[key];
  if (raw === undefined || raw === null || raw === "") return fallback;
  return timeField(values, key, label);
}

function isDeleted(values: Record<string, unknown>): boolean {
  const raw = values.deleted;
  if (typeof raw === "boolean") return raw;
  if (typeof raw === "number") return raw !== 0;
  if (typeof raw === "string") {
    const text = raw.trim().toLowerCase();
    return text === "true" || text === "1";
  }
  return false;
}

function positiveInteger(
  values: Record<string, unknown>,
  key: string,
  label: string,
  description: string,
): number {
  const numeric = numericField(values, key, label);
  if (!Number.isInteger(numeric) || numeric <= 0) {
    invalid(`${label}的${description}必须为正整数`);
  }
  return numeric;
}

function ppmValue(
  values: Record<string, unknown>,
  key: string,
  label: string,
): number {
  const numeric = numericField(values, key, label);
  if (!Number.isInteger(numeric) || numeric < 0) {
    invalid(`${label}的 ${key} 必须为非负整数 ppm`);
  }
  return numeric;
}

function yuanToMilli(value: number, label: string, key: string): number {
  const milli = Math.round(value * 1000);
  if (!Number.isSafeInteger(milli)) invalid(`${label}的 ${key} 超出范围`);
  return milli;
}

function parseTags(values: Record<string, unknown>): string[] {
  const text = textOf(values, "tags");
  if (!text.trim()) return [];
  return [
    ...new Set(
      text
        .split(/[,，]/)
        .map((tag) => tag.trim())
        .filter(Boolean),
    ),
  ];
}

function recordIdOf(record: TencentRemoteRecord): string {
  const id = typeof record.recordId === "string" ? record.recordId.trim() : "";
  if (!id) invalid("远端记录缺少 record_id");
  return id;
}

function instrumentMapFor(
  instruments: Iterable<Instrument>,
): Map<string, Instrument> {
  return new Map(Array.from(instruments, (instrument) => [instrument.id, instrument]));
}

function roundPriceToDecimals(milli: number, decimals: 2 | 3): number {
  if (decimals === 3) return milli;
  return Math.round(milli / 10) * 10;
}

export function parseRemoteTrades(
  remoteRecords: TencentRemoteRecord[],
  instruments: Iterable<Instrument>,
): MirrorParseResult<Trade> {
  const instrumentMap = instrumentMapFor(instruments);
  const records: Trade[] = [];
  const mappings: MirrorMapping[] = [];
  const warnings: string[] = [];
  let warningTotal = 0;

  for (const remote of remoteRecords) {
    const values = remote.values;
    if (isDeleted(values)) continue;
    const recordId = recordIdOf(remote);
    const id = requiredText(values, "trade_id", "交易");
    const label = `交易 ${id}`;
    if (records.some((trade) => trade.id === id)) {
      invalid(`交易 id 重复：${id}`);
    }
    const instrumentId = requiredText(values, "instrument_id", label);
    const instrument = instrumentMap.get(instrumentId);
    if (instrument?.kind === "index") {
      invalid(`指数不能记交易：${instrumentId}`);
    }
    const sideText = requiredText(values, "side", label);
    if (sideText !== "buy" && sideText !== "sell") {
      invalid(`${label}的方向不正确：${sideText}`);
    }
    const tradedAt = timeField(values, "traded_at", label);
    const quantity = positiveInteger(values, "quantity", label, "数量");
    const priceYuan = numericField(values, "price", label);
    if (priceYuan <= 0) invalid(`${label}的价格必须大于 0`);
    const priceMilli = yuanToMilli(priceYuan, label, "price");
    const priceDecimals = instrument?.priceDecimals ?? 3;
    const roundedPrice = roundPriceToDecimals(priceMilli, priceDecimals);
    if (roundedPrice <= 0) invalid(`${label}的价格必须大于 0`);
    if (roundedPrice !== priceMilli) {
      warningTotal += 1;
      if (warnings.length < MAX_MIRROR_WARNINGS) {
        warnings.push(
          `${instrumentId} 的交易价格 ${String(priceYuan)} 超出 ${priceDecimals} 位小数精度，已四舍五入为 ${formatPrice(roundedPrice, priceDecimals)}`,
        );
      }
    }
    const minCommissionYuan = numericField(values, "min_commission", label);
    if (minCommissionYuan < 0) invalid(`${label}的最低佣金不能为负`);
    const minCommissionCent = Math.round(minCommissionYuan * 100);
    if (!Number.isSafeInteger(minCommissionCent)) {
      invalid(`${label}的最低佣金超出范围`);
    }
    const commissionPpm = ppmValue(values, "commission_ppm", label);
    const stampDutyPpm = ppmValue(values, "stamp_duty_ppm", label);
    const createdAt = optionalTimeField(values, "created_at", tradedAt, label);
    const updatedAt = optionalTimeField(values, "updated_at", tradedAt, label);
    const account = optionalText(values, "account");
    const rationale = optionalText(values, "rationale");
    const note = optionalText(values, "note");
    const trade: Trade = {
      id,
      instrumentId,
      side: sideText,
      tradedAt,
      priceMilli: roundedPrice,
      quantity,
      minCommissionCent,
      commissionPpm,
      stampDutyPpm,
      tags: parseTags(values),
      createdAt,
      updatedAt,
      syncState: "synced",
    };
    if (account !== undefined) trade.account = account;
    if (rationale !== undefined) trade.rationale = rationale;
    if (note !== undefined) trade.note = note;
    records.push(trade);
    mappings.push({ entityId: id, remoteRecordId: recordId });
  }

  return { records, mappings, warnings, warningTotal };
}

export function parseRemoteOpenings(
  remoteRecords: TencentRemoteRecord[],
  instruments: Iterable<Instrument>,
): MirrorParseResult<OpeningPosition> {
  const instrumentMap = instrumentMapFor(instruments);
  const records: OpeningPosition[] = [];
  const mappings: MirrorMapping[] = [];

  for (const remote of remoteRecords) {
    const values = remote.values;
    if (isDeleted(values)) continue;
    const recordId = recordIdOf(remote);
    const id = requiredText(values, "opening_id", "期初持仓");
    const label = `期初持仓 ${id}`;
    if (records.some((opening) => opening.id === id)) {
      invalid(`期初持仓 id 重复：${id}`);
    }
    const instrumentId = requiredText(values, "instrument_id", label);
    const instrument = instrumentMap.get(instrumentId);
    if (instrument?.kind === "index") {
      invalid(`指数不能设期初持仓：${instrumentId}`);
    }
    const effectiveAt = timeField(values, "effective_at", label);
    const quantity = positiveInteger(values, "quantity", label, "数量");
    const costYuan = numericField(values, "cost", label);
    if (costYuan < 0) invalid(`${label}的成本不能为负`);
    const costMilli = yuanToMilli(costYuan, label, "cost");
    const createdAt = optionalTimeField(values, "created_at", effectiveAt, label);
    const updatedAt = optionalTimeField(values, "updated_at", effectiveAt, label);
    const note = optionalText(values, "note");
    const opening: OpeningPosition = {
      id,
      instrumentId,
      effectiveAt,
      quantity,
      costMilli,
      createdAt,
      updatedAt,
      syncState: "synced",
    };
    if (note !== undefined) opening.note = note;
    records.push(opening);
    mappings.push({ entityId: id, remoteRecordId: recordId });
  }

  return { records, mappings, warnings: [], warningTotal: 0 };
}
