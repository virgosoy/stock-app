import { describe, expect, it } from "vitest";
import type { Instrument, OpeningPosition, Trade } from "../domain/types";
import { TencentMcpError } from "./errors";
import { TENCENT_TABLES, type RemoteField, type TencentTableSpec, type TableValidationResult } from "./schema";
import type { MirrorFieldValues, MirrorMapping, TencentRemoteRecord } from "./mirror";
import {
  fetchMirrorSnapshot,
  pushMirror,
  type MirrorSyncClient,
  type TencentSheetRecords,
} from "./sync";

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
];

function specFields(spec: TencentTableSpec): RemoteField[] {
  return spec.fields.map((field, index) => ({
    id: `f${index}`,
    title: field.title,
    type: field.type,
    ...(field.currencyType !== undefined ? { currencyType: field.currencyType } : {}),
    ...(field.decimals !== undefined ? { decimals: field.decimals } : {}),
  }));
}

const TRADE: Trade = {
  id: "t1",
  instrumentId: "sh510300",
  side: "buy",
  tradedAt: 1_760_000_000_000,
  priceMilli: 4067,
  quantity: 1000,
  minCommissionCent: 500,
  commissionPpm: 250,
  stampDutyPpm: 500,
  tags: ["低吸"],
  createdAt: 1_760_000_000_100,
  updatedAt: 1_760_000_000_200,
  syncState: "pending",
};

const OPENING: OpeningPosition = {
  id: "o1",
  instrumentId: "sh510300",
  effectiveAt: 1_750_000_000_000,
  quantity: 1000,
  costMilli: 4_072_000,
  createdAt: 1_750_000_000_100,
  updatedAt: 1_750_000_000_200,
  syncState: "pending",
};

interface FakeCalls {
  validateFields: Array<{ fileId: string; sheetId: string; spec: TencentTableSpec }>;
  addRecords: Array<{ fileId: string; sheetId: string; records: MirrorFieldValues[] }>;
  updateRecords: Array<{
    fileId: string;
    sheetId: string;
    updates: Array<{ recordId: string; fieldValues: MirrorFieldValues }>;
  }>;
  upsertMetaRows: Array<{ fileId: string; sheetId: string; rows: Record<string, string> }>;
  listAllRecords: Array<{ fileId: string; sheetId: string }>;
}

class FakeMirrorClient implements MirrorSyncClient {
  calls: FakeCalls = {
    validateFields: [],
    addRecords: [],
    updateRecords: [],
    upsertMetaRows: [],
    listAllRecords: [],
  };
  validation: Record<string, TableValidationResult> = {};
  nextRecordId = 1;
  metaError: Error | null = null;
  sheetFields: Record<string, RemoteField[]> = {
    "t-trades": specFields(TENCENT_TABLES.trades),
    "t-openings": specFields(TENCENT_TABLES.openings),
  };
  sheetRecords: Record<string, TencentRemoteRecord[]> = {};

  async validateFields(
    fileId: string,
    sheetId: string,
    spec: TencentTableSpec,
  ): Promise<TableValidationResult> {
    this.calls.validateFields.push({ fileId, sheetId, spec });
    return this.validation[sheetId] ?? { ok: true, issues: [] };
  }

  async addRecords(
    fileId: string,
    sheetId: string,
    records: MirrorFieldValues[],
  ): Promise<string[]> {
    this.calls.addRecords.push({ fileId, sheetId, records });
    return records.map(() => `rec-${this.nextRecordId++}`);
  }

  async updateRecords(
    fileId: string,
    sheetId: string,
    updates: Array<{ recordId: string; fieldValues: MirrorFieldValues }>,
  ): Promise<void> {
    this.calls.updateRecords.push({ fileId, sheetId, updates });
  }

  async upsertMetaRows(
    fileId: string,
    sheetId: string,
    rows: Record<string, string>,
  ): Promise<void> {
    this.calls.upsertMetaRows.push({ fileId, sheetId, rows });
    if (this.metaError) throw this.metaError;
  }

  async listAllRecords(fileId: string, sheetId: string): Promise<TencentSheetRecords> {
    this.calls.listAllRecords.push({ fileId, sheetId });
    return {
      fields: this.sheetFields[sheetId] ?? [],
      records: this.sheetRecords[sheetId] ?? [],
    };
  }
}

function baseInput(overrides: Partial<Parameters<typeof pushMirror>[1]> = {}) {
  return {
    fileId: "file-1",
    tradesSheetId: "t-trades",
    openingsSheetId: "t-openings",
    metaSheetId: "t-meta",
    pendingTrades: [] as Trade[],
    pendingOpenings: [] as OpeningPosition[],
    deletions: [] as Array<{ entityType: "trade" | "opening"; entityId: string }>,
    mirrorIds: new Map<string, string>(),
    now: 1_760_000_500_000,
    ...overrides,
  };
}

function fieldText(entries: MirrorFieldValues, field: string): string {
  const entry = entries.find((item) => item.field === field);
  const text = entry?.text_value as { items: Array<{ text: string }> } | undefined;
  return text?.items.map((item) => item.text).join("") ?? "";
}

function fieldNumber(entries: MirrorFieldValues, field: string): number | undefined {
  const entry = entries.find((item) => item.field === field);
  return typeof entry?.number_value === "number" ? entry.number_value : undefined;
}

describe("pushMirror", () => {
  it("creates pending trades and openings, records mappings and updates meta", async () => {
    const client = new FakeMirrorClient();
    const mappings: MirrorMapping[] = [];
    const outcome = await pushMirror(client, baseInput({
      pendingTrades: [TRADE],
      pendingOpenings: [OPENING],
    }), {
      onMappingsAdded: (added) => {
        mappings.push(...added);
      },
    });

    expect(outcome.counts).toEqual({ trades: 1, openings: 1, deleted: 0 });
    expect(outcome.addedMappings).toEqual([
      { entityId: "t1", remoteRecordId: "rec-1" },
      { entityId: "o1", remoteRecordId: "rec-2" },
    ]);
    expect(mappings).toEqual(outcome.addedMappings);
    expect(outcome.removedMappingIds).toEqual([]);

    const tradeCall = client.calls.addRecords.find((call) => call.sheetId === "t-trades");
    expect(tradeCall?.records).toHaveLength(1);
    expect(fieldText(tradeCall!.records[0], "trade_id")).toBe("t1");
    expect(fieldNumber(tradeCall!.records[0], "price")).toBe(4.067);
    expect(fieldNumber(tradeCall!.records[0], "commission_ppm")).toBe(250);
    const openingCall = client.calls.addRecords.find((call) => call.sheetId === "t-openings");
    expect(fieldText(openingCall!.records[0], "opening_id")).toBe("o1");
    expect(fieldNumber(openingCall!.records[0], "cost")).toBe(4072);

    expect(client.calls.upsertMetaRows).toEqual([
      {
        fileId: "file-1",
        sheetId: "t-meta",
        rows: {
          schema_version: "1",
          last_sync_at: "1760000500000",
          app_version: "0.1.0",
        },
      },
    ]);
  });

  it("updates existing rows by mapped record id instead of adding duplicates", async () => {
    const client = new FakeMirrorClient();
    const edited: Trade = { ...TRADE, note: "改过", updatedAt: TRADE.updatedAt + 1 };
    const outcome = await pushMirror(
      client,
      baseInput({
        pendingTrades: [edited],
        pendingOpenings: [{ ...OPENING, quantity: 2000 }],
        mirrorIds: new Map([
          ["t1", "rec-t1"],
          ["o1", "rec-o1"],
        ]),
      }),
    );
    expect(client.calls.addRecords).toEqual([]);
    const tradeUpdate = client.calls.updateRecords.find((call) => call.sheetId === "t-trades");
    expect(tradeUpdate?.updates).toHaveLength(1);
    expect(tradeUpdate?.updates[0].recordId).toBe("rec-t1");
    expect(fieldText(tradeUpdate!.updates[0].fieldValues, "note")).toBe("改过");
    const openingUpdate = client.calls.updateRecords.find((call) => call.sheetId === "t-openings");
    expect(openingUpdate?.updates[0].recordId).toBe("rec-o1");
    expect(fieldNumber(openingUpdate!.updates[0].fieldValues, "quantity")).toBe(2000);
    expect(outcome.counts).toEqual({ trades: 1, openings: 1, deleted: 0 });
    expect(outcome.addedMappings).toEqual([]);
  });

  it("soft-deletes rows by mapped record id and resolves unmapped deletions", async () => {
    const client = new FakeMirrorClient();
    const outcome = await pushMirror(
      client,
      baseInput({
        deletions: [
          { entityType: "trade", entityId: "t1" },
          { entityType: "opening", entityId: "o1" },
          { entityType: "trade", entityId: "never-synced" },
        ],
        mirrorIds: new Map([
          ["t1", "rec-t1"],
          ["o1", "rec-o1"],
        ]),
      }),
    );
    const tradeUpdate = client.calls.updateRecords.find((call) => call.sheetId === "t-trades");
    expect(tradeUpdate?.updates).toEqual([
      {
        recordId: "rec-t1",
        fieldValues: [{ field: "deleted", bool_value: true }],
      },
    ]);
    const openingUpdate = client.calls.updateRecords.find((call) => call.sheetId === "t-openings");
    expect(openingUpdate?.updates).toEqual([
      {
        recordId: "rec-o1",
        fieldValues: [{ field: "deleted", bool_value: true }],
      },
    ]);
    expect(outcome.counts).toEqual({ trades: 0, openings: 0, deleted: 2 });
    expect(outcome.removedMappingIds).toEqual(["t1", "o1"]);
    expect(outcome.resolvedDeletions).toEqual([
      { entityType: "trade", entityId: "t1" },
      { entityType: "opening", entityId: "o1" },
      { entityType: "trade", entityId: "never-synced" },
    ]);
  });

  it("fails with a schema error before writing when required columns are invalid", async () => {
    const client = new FakeMirrorClient();
    client.validation["t-trades"] = { ok: false, issues: ["缺少列 trade_id"] };
    try {
      await pushMirror(client, baseInput({ pendingTrades: [TRADE] }));
      throw new Error("expected rejection");
    } catch (error) {
      const mapped = error as TencentMcpError;
      expect(mapped).toBeInstanceOf(TencentMcpError);
      expect(mapped.kind).toBe("schema");
      expect(mapped.message).toContain("trade_id");
    }
    expect(client.calls.addRecords).toEqual([]);
    expect(client.calls.upsertMetaRows).toEqual([]);
  });

  it("persists added mappings immediately so a later failure cannot cause duplicates", async () => {
    const client = new FakeMirrorClient();
    client.metaError = new Error("network down");
    const saved: MirrorMapping[] = [];
    await expect(
      pushMirror(
        client,
        baseInput({ pendingTrades: [TRADE] }),
        {
          onMappingsAdded: (added) => {
            saved.push(...added);
          },
        },
      ),
    ).rejects.toThrow(/network down/);
    expect(saved).toEqual([{ entityId: "t1", remoteRecordId: "rec-1" }]);
  });
});

describe("fetchMirrorSnapshot", () => {
  function remoteTrade(values: Record<string, unknown>, recordId = "rec-t1"): TencentRemoteRecord {
    return {
      recordId,
      values: {
        trade_id: "t1",
        instrument_id: "sh510300",
        side: "buy",
        traded_at: "1760000000000",
        quantity: 1000,
        price: 4.067,
        min_commission: 5,
        commission_ppm: 250,
        stamp_duty_ppm: 500,
        tags: "低吸",
        created_at: "1760000000100",
        updated_at: "1760000000200",
        deleted: false,
        ...values,
      },
    };
  }

  it("validates fields and returns parsed, non-deleted rows with mappings", async () => {
    const client = new FakeMirrorClient();
    client.sheetRecords["t-trades"] = [
      remoteTrade({ deleted: true, trade_id: "gone" }, "rec-gone"),
      remoteTrade({ amount: 999999, commission_rate: "99%" }, "rec-live"),
    ];
    client.sheetRecords["t-openings"] = [
      {
        recordId: "rec-o1",
        values: {
          opening_id: "o1",
          instrument_id: "sh510300",
          effective_at: "1750000000000",
          quantity: 1000,
          cost: 4072,
          deleted: false,
        },
      },
    ];
    const snapshot = await fetchMirrorSnapshot(client, {
      fileId: "file-1",
      tradesSheetId: "t-trades",
      openingsSheetId: "t-openings",
      instruments: INSTRUMENTS,
    });
    expect(snapshot.trades).toHaveLength(1);
    expect(snapshot.trades[0]).toMatchObject({
      id: "t1",
      priceMilli: 4067,
      commissionPpm: 250,
      syncState: "synced",
    });
    expect(snapshot.openingPositions).toHaveLength(1);
    expect(snapshot.openingPositions[0]).toMatchObject({
      id: "o1",
      costMilli: 4_072_000,
      syncState: "synced",
    });
    expect(snapshot.mappings).toEqual([
      { entityId: "t1", remoteRecordId: "rec-live" },
      { entityId: "o1", remoteRecordId: "rec-o1" },
    ]);
  });

  it("rejects when remote sheet fields do not match the mirror contract", async () => {
    const client = new FakeMirrorClient();
    client.sheetFields["t-trades"] = [];
    try {
      await fetchMirrorSnapshot(client, {
        fileId: "file-1",
        tradesSheetId: "t-trades",
        openingsSheetId: "t-openings",
        instruments: INSTRUMENTS,
      });
      throw new Error("expected rejection");
    } catch (error) {
      const mapped = error as TencentMcpError;
      expect(mapped.kind).toBe("schema");
      expect(mapped.message).toContain("trade_id");
    }
  });
});
