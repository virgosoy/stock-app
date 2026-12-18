import { describe, expect, it } from "vitest";
import {
  PROBE_EXPECTED,
  PROBE_TRADE_ID,
  TENCENT_TABLES,
  buildProbeFieldValues,
  formatDateValue,
  normalizeFieldType,
  normalizeRemoteField,
  parseFieldValues,
  probeMatches,
  validateTableFields,
} from "./schema";

describe("tencent field types", () => {
  it("normalizes string and numeric field types", () => {
    expect(normalizeFieldType("currency")).toBe("currency");
    expect(normalizeFieldType(26)).toBe("currency");
    expect(normalizeFieldType("FIELD_TYPE_CURRENCY")).toBe("currency");
    expect(normalizeFieldType(28)).toBe("percentage");
    expect(normalizeFieldType("dateTime")).toBe("dateTime");
    expect(normalizeFieldType("DATE_TIME")).toBe("dateTime");
    expect(normalizeFieldType(3)).toBe("checkbox");
  });

  it("reads remote field properties in snake_case or camelCase", () => {
    expect(
      normalizeRemoteField({
        field_id: "f1",
        field_title: "price",
        field_type: "currency",
        property_currency: { currency_type: 1, decimal_places: 3 },
      }),
    ).toEqual({ id: "f1", title: "price", type: "currency", currencyType: 1, decimals: 3 });
    expect(
      normalizeRemoteField({
        fieldId: "f2",
        fieldTitle: "min_commission",
        fieldType: 26,
        propertyCurrency: { currencyType: 1, decimalPlaces: 2 },
      }),
    ).toEqual({
      id: "f2",
      title: "min_commission",
      type: "currency",
      currencyType: 1,
      decimals: 2,
    });
  });
});

describe("validateTableFields", () => {
  const tradesFields = TENCENT_TABLES.trades.fields
    .filter((field) => !field.computed)
    .map((field, index) => ({
      id: `f${index}`,
      title: field.title,
      type: field.type,
      currencyType: field.currencyType,
      decimals: field.decimals,
    }));

  it("accepts the full required schema for stock_trades", () => {
    const result = validateTableFields(TENCENT_TABLES.trades, tradesFields);
    expect(result).toEqual({ ok: true, issues: [] });
  });

  it("reports missing columns, wrong types, non-CNY currency and wrong decimals", () => {
    const broken = tradesFields
      .filter((field) => field.title !== "trade_id")
      .map((field) => {
        if (field.title === "price") return { ...field, currencyType: 2, decimals: 2 };
        if (field.title === "min_commission") return { ...field, type: "number" };
        if (field.title === "commission_ppm") return { ...field, type: "text" };
        return field;
      });
    const result = validateTableFields(TENCENT_TABLES.trades, broken);
    expect(result.ok).toBe(false);
    const text = result.issues.join("\n");
    expect(text).toContain("trade_id");
    expect(text).toContain("price");
    expect(text).toContain("人民币");
    expect(text).toContain("3 位小数");
    expect(text).toContain("min_commission");
    expect(text).toContain("commission_ppm");
  });

  it("treats computed columns as optional but validates them when present", () => {
    const openingSchema = TENCENT_TABLES.openings.fields.map((field, index) => ({
      id: `f${index}`,
      title: field.title,
      type: field.type,
      currencyType: field.currencyType,
      decimals: field.decimals,
    }));
    expect(validateTableFields(TENCENT_TABLES.openings, openingSchema).ok).toBe(true);

    const missingComputed = tradesFields;
    // computed columns are not part of tradesFields, and validation still passes
    expect(validateTableFields(TENCENT_TABLES.trades, missingComputed).ok).toBe(true);

    const wrongComputed = [
      ...missingComputed,
      { id: "c1", title: "amount", type: "number" },
    ];
    const result = validateTableFields(TENCENT_TABLES.trades, wrongComputed);
    expect(result.ok).toBe(false);
    expect(result.issues.join("\n")).toContain("amount");
  });
});

describe("record field values", () => {
  it("writes text, currency/number, dateTime and checkbox using oneof keys", () => {
    const entries = buildProbeFieldValues(1_760_000_000_000);
    const byField = new Map(
      entries.map((entry) => [entry.field as string, entry]),
    );
    expect(byField.get("trade_id")).toEqual({
      field: "trade_id",
      text_value: { items: [{ text: PROBE_TRADE_ID, type: "text" }] },
    });
    expect(byField.get("price")).toEqual({ field: "price", number_value: 4.067 });
    expect(byField.get("min_commission")).toEqual({
      field: "min_commission",
      number_value: 5,
    });
    expect(byField.get("commission_ppm")).toEqual({
      field: "commission_ppm",
      number_value: 250,
    });
    expect(byField.get("traded_at")).toEqual({
      field: "traded_at",
      string_value: "1760000000000",
    });
    expect(byField.get("deleted")).toEqual({
      field: "deleted",
      bool_value: false,
    });
    expect(byField.get("commission_rate")).toEqual({
      field: "commission_rate",
      text_value: { items: [{ text: "0.025%", type: "text" }] },
    });
  });

  it("parses list_records field_values in array or map form", () => {
    const fromArray = parseFieldValues([
      { field: "price", number_value: 4.067 },
      { field: "min_commission", number_value: 5 },
      { field: "commission_ppm", number_value: 250 },
      { field: "trade_id", text_value: { items: [{ text: "__probe__", type: "text" }] } },
      { field: "deleted", bool_value: false },
      { field: "traded_at", string_value: "1760000000000" },
    ]);
    expect(fromArray).toEqual({
      price: 4.067,
      min_commission: 5,
      commission_ppm: 250,
      trade_id: "__probe__",
      deleted: false,
      traded_at: "1760000000000",
    });

    expect(parseFieldValues({ price: 4.067, deleted: true })).toEqual({
      price: 4.067,
      deleted: true,
    });
  });

  it("matches probe values by expected precision", () => {
    expect(
      probeMatches({
        price: 4.067,
        min_commission: 5,
        commission_ppm: 250,
      }),
    ).toEqual({ ok: true, mismatches: [] });
    expect(
      probeMatches({
        price: 4.0670001,
        min_commission: 5.0,
        commission_ppm: 250,
      }).ok,
    ).toBe(true);
    const bad = probeMatches({
      price: 4.068,
      min_commission: 5,
      commission_ppm: 250,
    });
    expect(bad.ok).toBe(false);
    expect(bad.mismatches[0]).toContain("price");
    const fractionalPpm = probeMatches({
      price: 4.067,
      min_commission: 5,
      commission_ppm: 250.4,
    });
    expect(fractionalPpm.ok).toBe(false);
    expect(fractionalPpm.mismatches.join(" ")).toContain("commission_ppm");
    expect(PROBE_EXPECTED.price).toBe(4.067);
  });

  it("formats numeric date values as millisecond strings", () => {
    expect(formatDateValue(1_760_000_000_000)).toBe("1760000000000");
    expect(formatDateValue("1760000000000")).toBe("1760000000000");
  });
});
