import { formatRatePercent } from "../domain/money";

export type TencentFieldType =
  | "text"
  | "number"
  | "currency"
  | "dateTime"
  | "checkbox";

export interface TencentFieldSpec {
  title: string;
  type: TencentFieldType;
  decimals?: number;
  currencyType?: number;
  computed?: boolean;
}

export interface TencentTableSpec {
  name: string;
  fields: TencentFieldSpec[];
}

export interface RemoteField {
  id: string;
  title: string;
  type: string;
  currencyType?: number;
  decimals?: number;
}

export const TENCENT_TABLES: Record<
  "trades" | "openings" | "meta",
  TencentTableSpec
> = {
  trades: {
    name: "stock_trades",
    fields: [
      { title: "trade_id", type: "text" },
      { title: "instrument_id", type: "text" },
      { title: "side", type: "text" },
      { title: "traded_at", type: "dateTime" },
      { title: "quantity", type: "number" },
      { title: "price", type: "currency", currencyType: 1, decimals: 3 },
      { title: "min_commission", type: "currency", currencyType: 1, decimals: 2 },
      { title: "amount", type: "currency", currencyType: 1, decimals: 2, computed: true },
      { title: "commission", type: "currency", currencyType: 1, decimals: 2, computed: true },
      { title: "stamp_duty", type: "currency", currencyType: 1, decimals: 2, computed: true },
      { title: "fee", type: "currency", currencyType: 1, decimals: 2, computed: true },
      { title: "commission_ppm", type: "number" },
      { title: "stamp_duty_ppm", type: "number" },
      { title: "commission_rate", type: "text" },
      { title: "stamp_duty_rate", type: "text" },
      { title: "account", type: "text" },
      { title: "rationale", type: "text" },
      { title: "tags", type: "text" },
      { title: "note", type: "text" },
      { title: "created_at", type: "dateTime" },
      { title: "updated_at", type: "dateTime" },
      { title: "deleted", type: "checkbox" },
    ],
  },
  openings: {
    name: "stock_openings",
    fields: [
      { title: "opening_id", type: "text" },
      { title: "instrument_id", type: "text" },
      { title: "effective_at", type: "dateTime" },
      { title: "quantity", type: "number" },
      { title: "cost", type: "currency", currencyType: 1, decimals: 2 },
      { title: "note", type: "text" },
      { title: "created_at", type: "dateTime" },
      { title: "updated_at", type: "dateTime" },
      { title: "deleted", type: "checkbox" },
    ],
  },
  meta: {
    name: "stock_meta",
    fields: [
      { title: "key", type: "text" },
      { title: "value", type: "text" },
    ],
  },
};

export const TENCENT_TABLE_NAMES = [
  TENCENT_TABLES.trades.name,
  TENCENT_TABLES.openings.name,
  TENCENT_TABLES.meta.name,
] as const;

export const PROBE_TRADE_ID = "__stock_app_probe__";

export const PROBE_EXPECTED = {
  price: 4.067,
  min_commission: 5,
  commission_ppm: 250,
} as const;

const PROBE_DECIMALS: Record<keyof typeof PROBE_EXPECTED, number> = {
  price: 3,
  min_commission: 2,
  commission_ppm: 0,
};

const NUMERIC_TYPE_NAMES: Record<number, string> = {
  1: "text",
  2: "number",
  3: "checkbox",
  4: "dateTime",
  8: "url",
  9: "select",
  10: "createdUser",
  11: "modifiedUser",
  12: "createdTime",
  13: "modifiedTime",
  14: "progress",
  15: "phoneNumber",
  16: "email",
  17: "singleSelect",
  18: "reference",
  25: "autoNumber",
  26: "currency",
  28: "percentage",
};

const STRING_TYPE_ALIASES: Record<string, string> = {
  text: "text",
  number: "number",
  checkbox: "checkbox",
  bool: "checkbox",
  boolean: "checkbox",
  datetime: "dateTime",
  date: "dateTime",
  date_time: "dateTime",
  currency: "currency",
  percentage: "percentage",
  percent: "percentage",
  progress: "progress",
  url: "url",
  select: "select",
  singleselect: "singleSelect",
  single_select: "singleSelect",
};

export function normalizeFieldType(raw: unknown): string {
  if (typeof raw === "number") return NUMERIC_TYPE_NAMES[raw] ?? String(raw);
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (/^\d+$/.test(trimmed)) {
      const numeric = Number(trimmed);
      return NUMERIC_TYPE_NAMES[numeric] ?? trimmed;
    }
    let key = trimmed.toLowerCase().replace(/^field_type_/, "");
    if (key.startsWith("fieldtype")) key = key.slice("fieldtype".length);
    key = key.replace(/-/g, "_");
    const compact = key.replace(/_/g, "");
    return STRING_TYPE_ALIASES[key] ?? STRING_TYPE_ALIASES[compact] ?? trimmed;
  }
  return "";
}

export function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function firstNumber(...values: unknown[]): number | undefined {
  for (const value of values) {
    if (typeof value === "number" && Number.isFinite(value)) return value;
    if (typeof value === "string" && value.trim() !== "") {
      const numeric = Number(value);
      if (Number.isFinite(numeric)) return numeric;
    }
  }
  return undefined;
}

export function normalizeRemoteField(raw: unknown): RemoteField | null {
  const record = asRecord(raw);
  if (!record) return null;
  const title =
    record.field_title ?? record.fieldTitle ?? record.title ?? record.name;
  if (typeof title !== "string" || title.trim() === "") return null;
  const idValue = record.field_id ?? record.fieldId ?? record.id ?? "";
  const type = normalizeFieldType(
    record.field_type ?? record.fieldType ?? record.type,
  );
  const property =
    asRecord(record.propertyCurrency) ??
    asRecord(record.property_currency) ??
    asRecord(record.propertyNumber) ??
    asRecord(record.property_number) ??
    asRecord(record.property);
  const currencyType = firstNumber(
    property?.currencyType,
    property?.currency_type,
    record.currencyType,
    record.currency_type,
  );
  const decimals = firstNumber(
    property?.decimalPlaces,
    property?.decimal_places,
    record.decimalPlaces,
    record.decimal_places,
  );
  const field: RemoteField = {
    id: String(idValue),
    title: title.trim(),
    type,
  };
  if (currencyType !== undefined) field.currencyType = currencyType;
  if (decimals !== undefined) field.decimals = decimals;
  return field;
}

export interface TableValidationResult {
  ok: boolean;
  issues: string[];
}

export function validateTableFields(
  spec: TencentTableSpec,
  remoteFields: RemoteField[],
): TableValidationResult {
  const issues: string[] = [];
  const byTitle = new Map(remoteFields.map((field) => [field.title, field]));
  for (const expected of spec.fields) {
    const remote = byTitle.get(expected.title);
    if (!remote) {
      if (!expected.computed) issues.push(`缺少列 ${expected.title}`);
      continue;
    }
    if (remote.type !== expected.type) {
      issues.push(
        `列 ${expected.title} 类型应为 ${expected.type}（当前 ${remote.type || "未知"}）`,
      );
      continue;
    }
    if (expected.type === "currency") {
      const expectedCurrency = expected.currencyType ?? 1;
      const expectedDecimals = expected.decimals ?? 2;
      if (
        remote.currencyType !== expectedCurrency ||
        remote.decimals !== expectedDecimals
      ) {
        const currencyName = expectedCurrency === 1 ? "人民币 CNY" : `币种 ${expectedCurrency}`;
        issues.push(
          `列 ${expected.title} 需为原生${currencyName}且 ${expectedDecimals} 位小数（当前 currencyType=${remote.currencyType ?? "缺失"}，decimalPlaces=${remote.decimals ?? "缺失"}）`,
        );
      }
    }
  }
  return { ok: issues.length === 0, issues };
}

export function buildFieldValueEntry(
  field: string,
  type: TencentFieldType,
  value: string | number | boolean,
): Record<string, unknown> {
  switch (type) {
    case "text":
      return {
        field,
        text_value: { items: [{ text: String(value), type: "text" }] },
      };
    case "number":
    case "currency":
      return { field, number_value: Number(value) };
    case "dateTime":
      return { field, string_value: formatDateValue(value as number | string) };
    case "checkbox":
      return { field, bool_value: Boolean(value) };
  }
}

export function formatDateValue(value: number | string): string {
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new Error("日期数值无效");
    return String(Math.trunc(value));
  }
  const trimmed = value.trim();
  if (!/^\d+$/.test(trimmed)) throw new Error("日期需为毫秒时间戳字符串");
  return trimmed;
}

export function buildProbeFieldValues(now: number): Array<Record<string, unknown>> {
  const fields = TENCENT_TABLES.trades.fields;
  const entry = (
    title: string,
    value: string | number | boolean,
  ): Record<string, unknown> => {
    const spec = fields.find((field) => field.title === title);
    if (!spec) throw new Error(`未知探针列：${title}`);
    return buildFieldValueEntry(title, spec.type, value);
  };
  return [
    entry("trade_id", PROBE_TRADE_ID),
    entry("instrument_id", "sh510300"),
    entry("side", "buy"),
    entry("traded_at", now),
    entry("quantity", 100),
    entry("price", PROBE_EXPECTED.price),
    entry("min_commission", PROBE_EXPECTED.min_commission),
    entry("commission_ppm", PROBE_EXPECTED.commission_ppm),
    entry("stamp_duty_ppm", 500),
    entry("commission_rate", formatRatePercent(250)),
    entry("stamp_duty_rate", formatRatePercent(500)),
    entry("note", "stock-app 探针"),
    entry("created_at", now),
    entry("updated_at", now),
    entry("deleted", false),
  ];
}

function unwrapValue(raw: unknown): unknown {
  const record = asRecord(raw);
  if (!record) return raw;
  if ("number_value" in record) return Number(record.number_value);
  if ("bool_value" in record) return Boolean(record.bool_value);
  if ("string_value" in record) return String(record.string_value);
  if ("text_value" in record) return textFrom(record.text_value);
  if ("option_value" in record) return textFrom(record.option_value);
  if ("value" in record) return record.value;
  return raw;
}

function textFrom(raw: unknown): string {
  if (typeof raw === "string") return raw;
  const record = asRecord(raw);
  const items = record?.items;
  if (Array.isArray(items)) {
    return items
      .map((item) => {
        const entry = asRecord(item);
        return typeof entry?.text === "string" ? entry.text : "";
      })
      .join("");
  }
  if (Array.isArray(raw)) {
    return raw
      .map((item) => {
        const entry = asRecord(item);
        return typeof entry?.text === "string" ? entry.text : "";
      })
      .join("");
  }
  return raw === undefined || raw === null ? "" : String(raw);
}

export function parseFieldValues(
  raw: unknown,
  fieldIdToTitle?: Map<string, string>,
): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  if (Array.isArray(raw)) {
    for (const item of raw) {
      const entry = asRecord(item);
      if (!entry) continue;
      const keyValue = entry.field ?? entry.field_title ?? entry.fieldTitle;
      if (typeof keyValue !== "string") continue;
      result[fieldIdToTitle?.get(keyValue) ?? keyValue] = unwrapValue(entry);
    }
    return result;
  }
  const record = asRecord(raw);
  if (!record) return result;
  for (const [key, value] of Object.entries(record)) {
    result[fieldIdToTitle?.get(key) ?? key] = unwrapValue(value);
  }
  return result;
}

export function numericValue(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const numeric = Number(value);
    if (Number.isFinite(numeric)) return numeric;
  }
  return null;
}

export interface ProbeMatchResult {
  ok: boolean;
  mismatches: string[];
}

export function probeMatches(values: Record<string, unknown>): ProbeMatchResult {
  const mismatches: string[] = [];
  for (const key of Object.keys(PROBE_EXPECTED) as Array<keyof typeof PROBE_EXPECTED>) {
    const expected = PROBE_EXPECTED[key];
    const decimals = PROBE_DECIMALS[key];
    const actual = numericValue(values[key]);
    if (actual === null) {
      mismatches.push(`${key}：缺失（期望 ${expected}）`);
      continue;
    }
    const exact = decimals === 0;
    if (exact ? actual !== expected : Math.round(actual * 10 ** decimals) !== Math.round(expected * 10 ** decimals)) {
      mismatches.push(`${key}：读回 ${actual}，期望 ${expected}${exact ? "（整数）" : ""}`);
    }
  }
  return { ok: mismatches.length === 0, mismatches };
}
