import { describe, expect, it } from "vitest";
import type { Instrument, OpeningPosition, Trade } from "../domain/types";
import {
  deletedFieldValues,
  openingFieldValues,
  parseRemoteOpenings,
  parseRemoteTrades,
  tradeFieldValues,
  type TencentRemoteRecord,
} from "./mirror";
import { TencentMcpError } from "./errors";

const INSTRUMENTS: Instrument[] = [
  {
    id: "sh510300",
    market: "sh",
    code: "510300",
    kind: "etf",
    name: "沪深300ETF",
    pinyin: "hs300etf",
    pinyinInitials: "hs300etf",
    secid: "1.510300",
    priceDecimals: 3,
  },
  {
    id: "sh600519",
    market: "sh",
    code: "600519",
    kind: "stock",
    name: "贵州茅台",
    pinyin: "gzmt",
    pinyinInitials: "gzmt",
    secid: "1.600519",
    priceDecimals: 2,
  },
];

const TRADE: Trade = {
  id: "trade-1",
  instrumentId: "sh510300",
  side: "buy",
  tradedAt: 1_760_000_000_000,
  priceMilli: 4067,
  quantity: 1000,
  minCommissionCent: 500,
  commissionPpm: 250,
  stampDutyPpm: 500,
  account: "A股",
  rationale: "计划内",
  tags: ["低吸", "计划内"],
  note: "备注",
  createdAt: 1_760_000_000_100,
  updatedAt: 1_760_000_000_200,
  syncState: "pending",
};

const OPENING: OpeningPosition = {
  id: "opening-1",
  instrumentId: "sh510300",
  effectiveAt: 1_750_000_000_000,
  quantity: 1000,
  costMilli: 4_072_000,
  note: "底仓",
  createdAt: 1_750_000_000_100,
  updatedAt: 1_750_000_000_200,
  syncState: "pending",
};

function fieldMap(entries: Array<Record<string, unknown>>): Map<string, Record<string, unknown>> {
  return new Map(entries.map((entry) => [String(entry.field), entry]));
}

function tradeRecord(overrides: Record<string, unknown> = {}, recordId = "rec-t1"): TencentRemoteRecord {
  return {
    recordId,
    values: {
      trade_id: TRADE.id,
      instrument_id: TRADE.instrumentId,
      side: TRADE.side,
      traded_at: String(TRADE.tradedAt),
      quantity: TRADE.quantity,
      price: 4.067,
      min_commission: 5,
      commission_ppm: 250,
      stamp_duty_ppm: 500,
      commission_rate: "0.025%",
      stamp_duty_rate: "0.05%",
      account: TRADE.account,
      rationale: TRADE.rationale,
      tags: "低吸, 计划内",
      note: TRADE.note,
      created_at: String(TRADE.createdAt),
      updated_at: String(TRADE.updatedAt),
      deleted: false,
      ...overrides,
    },
  };
}

function openingRecord(overrides: Record<string, unknown> = {}, recordId = "rec-o1"): TencentRemoteRecord {
  return {
    recordId,
    values: {
      opening_id: OPENING.id,
      instrument_id: OPENING.instrumentId,
      effective_at: String(OPENING.effectiveAt),
      quantity: OPENING.quantity,
      cost: 4072,
      note: OPENING.note,
      created_at: String(OPENING.createdAt),
      updated_at: String(OPENING.updatedAt),
      deleted: false,
      ...overrides,
    },
  };
}

describe("mirror field values", () => {
  it("writes a trade with yuan amounts, ppm rates, display rate text and no computed columns", () => {
    const map = fieldMap(tradeFieldValues(TRADE));
    expect(map.get("trade_id")).toEqual({
      field: "trade_id",
      text_value: { items: [{ text: "trade-1", type: "text" }] },
    });
    expect(map.get("instrument_id")?.text_value).toEqual({
      items: [{ text: "sh510300", type: "text" }],
    });
    expect(map.get("side")?.text_value).toEqual({
      items: [{ text: "buy", type: "text" }],
    });
    expect(map.get("traded_at")).toEqual({
      field: "traded_at",
      string_value: "1760000000000",
    });
    expect(map.get("quantity")).toEqual({ field: "quantity", number_value: 1000 });
    expect(map.get("price")).toEqual({ field: "price", number_value: 4.067 });
    expect(map.get("min_commission")).toEqual({
      field: "min_commission",
      number_value: 5,
    });
    expect(map.get("commission_ppm")).toEqual({
      field: "commission_ppm",
      number_value: 250,
    });
    expect(map.get("stamp_duty_ppm")).toEqual({
      field: "stamp_duty_ppm",
      number_value: 500,
    });
    expect(map.get("commission_rate")?.text_value).toEqual({
      items: [{ text: "0.025%", type: "text" }],
    });
    expect(map.get("stamp_duty_rate")?.text_value).toEqual({
      items: [{ text: "0.05%", type: "text" }],
    });
    expect(map.get("tags")?.text_value).toEqual({
      items: [{ text: "低吸,计划内", type: "text" }],
    });
    expect(map.get("created_at")).toEqual({
      field: "created_at",
      string_value: "1760000000100",
    });
    expect(map.get("updated_at")).toEqual({
      field: "updated_at",
      string_value: "1760000000200",
    });
    expect(map.get("deleted")).toEqual({ field: "deleted", bool_value: false });
    for (const computed of ["amount", "commission", "stamp_duty", "fee"]) {
      expect(map.has(computed)).toBe(false);
    }
  });

  it("writes empty text for absent optional trade fields", () => {
    const map = fieldMap(
      tradeFieldValues({
        ...TRADE,
        account: undefined,
        rationale: undefined,
        tags: [],
        note: undefined,
      }),
    );
    for (const field of ["account", "rationale", "tags", "note"]) {
      expect(map.get(field)?.text_value).toEqual({
        items: [{ text: "", type: "text" }],
      });
    }
  });

  it("writes an opening position with yuan cost and soft-delete field values", () => {
    const map = fieldMap(openingFieldValues(OPENING));
    expect(map.get("opening_id")?.text_value).toEqual({
      items: [{ text: "opening-1", type: "text" }],
    });
    expect(map.get("effective_at")).toEqual({
      field: "effective_at",
      string_value: "1750000000000",
    });
    expect(map.get("quantity")).toEqual({ field: "quantity", number_value: 1000 });
    expect(map.get("cost")).toEqual({ field: "cost", number_value: 4072 });
    expect(map.get("note")?.text_value).toEqual({
      items: [{ text: "底仓", type: "text" }],
    });
    expect(map.get("deleted")).toEqual({ field: "deleted", bool_value: false });
    expect(deletedFieldValues()).toEqual([
      { field: "deleted", bool_value: true },
    ]);
  });
});

describe("mirror restore parsing", () => {
  it("restores active trades from authoritative columns and ignores computed/display columns", () => {
    const result = parseRemoteTrades(
      [
        tradeRecord({
          deleted: true,
          trade_id: "deleted-trade",
        }),
        tradeRecord(
          {
            price: 4.067,
            commission_ppm: 300,
            stamp_duty_ppm: 0,
            // 手改的展示列和计算列不应影响恢复。
            commission_rate: "99.99%",
            stamp_duty_rate: "88.88%",
            amount: 999_999,
            commission: 123,
            stamp_duty: 456,
            fee: 789,
          },
          "rec-t2",
        ),
      ],
      INSTRUMENTS,
    );
    expect(result.records).toHaveLength(1);
    expect(result.mappings).toEqual([
      { entityId: "trade-1", remoteRecordId: "rec-t2" },
    ]);
    expect(result.records[0]).toMatchObject({
      id: "trade-1",
      instrumentId: "sh510300",
      side: "buy",
      tradedAt: 1_760_000_000_000,
      priceMilli: 4067,
      quantity: 1000,
      minCommissionCent: 500,
      commissionPpm: 300,
      stampDutyPpm: 0,
      account: "A股",
      rationale: "计划内",
      tags: ["低吸", "计划内"],
      note: "备注",
      createdAt: 1_760_000_000_100,
      updatedAt: 1_760_000_000_200,
      syncState: "synced",
    });
  });

  it("rounds stock prices to 2 decimals and records a warning", () => {
    const result = parseRemoteTrades(
      [
        tradeRecord(
          {
            instrument_id: "sh600519",
            price: 1688.125,
          },
          "rec-stock",
        ),
      ],
      INSTRUMENTS,
    );
    expect(result.records[0].priceMilli).toBe(1_688_130);
    expect(result.warningTotal).toBe(1);
    expect(result.warnings[0]).toContain("sh600519");
    expect(result.warnings[0]).toContain("1688.125");
  });

  it("accepts numeric timestamps and multiple tag separators", () => {
    const result = parseRemoteTrades(
      [
        tradeRecord({
          traded_at: 1_760_000_000_000,
          tags: "低吸， 计划内,低吸 ,",
          account: "",
        }),
      ],
      INSTRUMENTS,
    );
    expect(result.records[0].tags).toEqual(["低吸", "计划内"]);
    expect(result.records[0].account).toBeUndefined();
    expect(result.records[0].tradedAt).toBe(1_760_000_000_000);
  });

  it("rejects invalid or duplicate active trade rows", () => {
    const expectMirrorError = (fn: () => unknown, fragment: string): void => {
      try {
        fn();
        throw new Error("expected rejection");
      } catch (error) {
        expect(error).toBeInstanceOf(TencentMcpError);
        const mapped = error as TencentMcpError;
        expect(mapped.kind).toBe("mirror-data");
        expect(mapped.message).toContain(fragment);
      }
    };

    expectMirrorError(
      () => parseRemoteTrades([tradeRecord({ side: "hold" })], INSTRUMENTS),
      "方向",
    );
    expectMirrorError(
      () => parseRemoteTrades([tradeRecord({ commission_ppm: 250.5 })], INSTRUMENTS),
      "commission_ppm",
    );
    expectMirrorError(
      () => parseRemoteTrades([tradeRecord({ trade_id: "" })], INSTRUMENTS),
      "trade_id",
    );
    expectMirrorError(
      () =>
        parseRemoteTrades(
          [tradeRecord({}, "rec-1"), tradeRecord({}, "rec-2")],
          INSTRUMENTS,
        ),
      "重复",
    );
    // 已删除的行不参与重复校验。
    expect(
      parseRemoteTrades(
        [
          tradeRecord({ deleted: true }, "rec-deleted"),
          tradeRecord({}, "rec-live"),
        ],
        INSTRUMENTS,
      ).records,
    ).toHaveLength(1);
  });

  it("restores openings, filters deleted and maps record ids", () => {
    const result = parseRemoteOpenings(
      [
        openingRecord({ deleted: true, opening_id: "gone" }, "rec-gone"),
        openingRecord({ note: "" }, "rec-o2"),
      ],
      INSTRUMENTS,
    );
    expect(result.records).toHaveLength(1);
    expect(result.records[0]).toMatchObject({
      id: "opening-1",
      instrumentId: "sh510300",
      effectiveAt: 1_750_000_000_000,
      quantity: 1000,
      costMilli: 4_072_000,
      createdAt: 1_750_000_000_100,
      updatedAt: 1_750_000_000_200,
      syncState: "synced",
    });
    expect(result.records[0].note).toBeUndefined();
    expect(result.mappings).toEqual([
      { entityId: "opening-1", remoteRecordId: "rec-o2" },
    ]);
  });

  it("rejects invalid opening rows", () => {
    expect(() =>
      parseRemoteOpenings([openingRecord({ quantity: 0 })], INSTRUMENTS),
    ).toThrow(/数量/);
    expect(() =>
      parseRemoteOpenings([openingRecord({ cost: -1 })], INSTRUMENTS),
    ).toThrow(/成本/);
  });
});
