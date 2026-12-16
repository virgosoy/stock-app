import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  buildBackup,
  buildBackupJson,
  computeBackupChecksum,
  parseBackupJson,
  type BackupData,
} from "./backup";
import type { AppData, Instrument } from "./types";

const instruments: Instrument[] = [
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
    pinyin: "guizhoumaotai",
    pinyinInitials: "gzmt",
    secid: "1.600519",
    priceDecimals: 2,
  },
];

const sampleData: AppData = {
  trades: [
    {
      id: "t1",
      instrumentId: "sh510300",
      side: "buy",
      tradedAt: 1_760_000_000_000,
      priceMilli: 4_067,
      quantity: 1000,
      minCommissionCent: 500,
      commissionPpm: 250,
      stampDutyPpm: 500,
      account: "A",
      rationale: "计划内",
      tags: ["低吸"],
      note: undefined,
      createdAt: 1_760_000_000_000,
      updatedAt: 1_760_000_000_100,
      syncState: "local",
    },
    {
      id: "t2",
      instrumentId: "sh600519",
      side: "sell",
      tradedAt: 1_760_000_500_000,
      priceMilli: 1_538_680,
      quantity: 100,
      minCommissionCent: 500,
      commissionPpm: 250,
      stampDutyPpm: 500,
      tags: [],
      createdAt: 1_760_000_500_000,
      updatedAt: 1_760_000_500_000,
      syncState: "synced",
    },
  ],
  openingPositions: [
    {
      id: "o1",
      instrumentId: "sh510300",
      effectiveAt: 1_759_000_000_000,
      quantity: 1000,
      costMilli: 4_072_000,
      note: "期初",
      createdAt: 1_759_000_000_000,
      updatedAt: 1_759_000_000_000,
      syncState: "local",
    },
  ],
  watchlist: [{ instrumentId: "sh600519", addedAt: 1_759_999_999_000, sortOrder: 0 }],
  feePresets: [
    {
      id: "default",
      name: "默认",
      minCommissionCent: 500,
      commissionPpm: 250,
      stampDutyPpm: 500,
      isDefault: true,
    },
    {
      id: "p2",
      name: "万三",
      minCommissionCent: 0,
      commissionPpm: 300,
      stampDutyPpm: 500,
      isDefault: false,
    },
  ],
  polling: { enabled: true, intervalMs: 5000 },
};

const EXPORTED_AT = 1_760_001_000_000;

function parseRaw<T = { data: BackupData; checksum: string }>(json: string): T {
  return JSON.parse(json) as T;
}

function resign(payload: { data: BackupData; checksum?: string }): string {
  payload.checksum = computeBackupChecksum(payload.data);
  return JSON.stringify(payload);
}

function stockTrade(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: "s1",
    instrumentId: "sh600519",
    side: "buy",
    tradedAt: 1_760_000_000_000,
    price: "10.12",
    quantity: 100,
    minCommission: "5.00",
    commissionRate: "0.025%",
    stampDutyRate: "0.05%",
    account: "",
    rationale: "",
    tags: [],
    note: "",
    createdAt: 1_760_000_000_000,
    updatedAt: 1_760_000_000_000,
    ...overrides,
  };
}

describe("backup export", () => {
  it("writes yuan strings, percent rates, version and checksum", () => {
    const backup = buildBackup(sampleData, instruments, EXPORTED_AT);
    expect(backup.app).toBe("stock-app");
    expect(backup.formatVersion).toBe(1);
    expect(backup.exportedAt).toBe(EXPORTED_AT);
    expect(backup.checksum).toBe(computeBackupChecksum(backup.data));
    expect(backup.checksum).toMatch(/^sha256:[0-9a-f]{64}$/);

    expect(backup.data.trades[0]).toEqual({
      id: "t1",
      instrumentId: "sh510300",
      side: "buy",
      tradedAt: 1_760_000_000_000,
      price: "4.067",
      quantity: 1000,
      minCommission: "5.00",
      commissionRate: "0.025%",
      stampDutyRate: "0.05%",
      account: "A",
      rationale: "计划内",
      tags: ["低吸"],
      note: "",
      createdAt: 1_760_000_000_000,
      updatedAt: 1_760_000_000_100,
    });
    expect(backup.data.trades[1].price).toBe("1538.68");
    expect(backup.data.openingPositions[0]).toEqual({
      id: "o1",
      instrumentId: "sh510300",
      effectiveAt: 1_759_000_000_000,
      quantity: 1000,
      cost: "4072.00",
      note: "期初",
      createdAt: 1_759_000_000_000,
      updatedAt: 1_759_000_000_000,
    });
    expect(backup.data.feePresets[0]).toEqual({
      id: "default",
      name: "默认",
      minCommission: "5.00",
      commissionRate: "0.025%",
      stampDutyRate: "0.05%",
      isDefault: true,
    });
    expect(backup.data.watchlist).toEqual([
      { instrumentId: "sh600519", addedAt: 1_759_999_999_000, sortOrder: 0 },
    ]);
    expect(backup.data.polling).toEqual({ enabled: true, intervalMs: 5000 });
  });

  it("omits stored unit cost, computed columns, sync metadata and secrets", () => {
    const withSecrets = {
      ...structuredClone(sampleData),
      gist: { enabled: true, token: "ghp_SUPER_SECRET" },
      tencent: { enabled: true, token: "tencent_SECRET" },
      accessToken: "SECRET",
      settings: [{ key: "gist", value: { token: "ghp_SUPER_SECRET" } }],
    } as unknown as AppData;
    const json = buildBackupJson(withSecrets, instruments, EXPORTED_AT);
    expect(json).not.toContain("SECRET");
    expect(json).not.toContain("token");
    expect(json).not.toContain("priceMilli");
    expect(json).not.toContain("costMilli");
    expect(json).not.toContain("minCommissionCent");
    expect(json).not.toContain("commissionPpm");
    expect(json).not.toContain("stampDutyPpm");
    expect(json).not.toContain("unitCost");
    expect(json).not.toContain("syncState");
    expect(json).not.toContain('"amount"');
    expect(json).not.toContain('"fee"');
    expect(json).not.toContain('"commission"');
    expect(json).not.toContain('"stampDuty"');
  });
});

describe("backup checksum", () => {
  it("hashes canonical JSON with sorted keys", () => {
    const canonical = '{"a":{"c":3,"d":2},"b":1}';
    const expected = `sha256:${createHash("sha256").update(canonical, "utf8").digest("hex")}`;
    expect(
      computeBackupChecksum({ b: 1, a: { d: 2, c: 3 } }),
    ).toBe(expected);
    expect(computeBackupChecksum({ a: { c: 3, d: 2 }, b: 1 })).toBe(expected);
    expect(computeBackupChecksum({ b: 1, a: { d: 2, c: 4 } })).not.toBe(expected);
  });
});

describe("backup round trip", () => {
  it("exports and imports the same data", () => {
    const json = buildBackupJson(sampleData, instruments, EXPORTED_AT);
    const parsed = parseBackupJson(json, instruments);
    const expected = structuredClone(sampleData);
    for (const trade of expected.trades) trade.syncState = "local";
    expect(parsed.data).toEqual(expected);
    expect(parsed.warnings).toEqual([]);
    expect(parsed.warningTotal).toBe(0);
  });

  it("keeps milli precision for opening cost when not a whole cent", () => {
    const data = structuredClone(sampleData);
    data.openingPositions[0].costMilli = 12_201;
    data.openingPositions[0].quantity = 3;
    const backup = buildBackup(data, instruments, EXPORTED_AT);
    expect(backup.data.openingPositions[0].cost).toBe("12.201");
    const parsed = parseBackupJson(JSON.stringify(backup), instruments);
    expect(parsed.data.openingPositions[0].costMilli).toBe(12_201);
  });

  it("summarizes counts and trade date range", () => {
    const json = buildBackupJson(sampleData, instruments, EXPORTED_AT);
    const parsed = parseBackupJson(json, instruments);
    expect(parsed.summary).toMatchObject({
      trades: 2,
      openingPositions: 1,
      watchlist: 1,
      feePresets: 2,
      earliestTradeAt: 1_760_000_000_000,
      latestTradeAt: 1_760_000_500_000,
      exportedAt: EXPORTED_AT,
    });
  });

  it("accepts numeric amounts and decimal or ppm rates", () => {
    const raw = parseRaw(buildBackupJson(sampleData, instruments, EXPORTED_AT));
    const trade = raw.data.trades[0] as unknown as Record<string, unknown>;
    trade.price = 4.067;
    trade.minCommission = 5;
    trade.commissionRate = 0.00025;
    trade.stampDutyRate = "500ppm";
    const opening = raw.data.openingPositions[0] as unknown as Record<string, unknown>;
    opening.cost = 4072;
    const preset = raw.data.feePresets[0] as unknown as Record<string, unknown>;
    preset.minCommission = 5;
    preset.commissionRate = 0.00025;
    const parsed = parseBackupJson(resign(raw), instruments);
    expect(parsed.data.trades[0].priceMilli).toBe(4_067);
    expect(parsed.data.trades[0].minCommissionCent).toBe(500);
    expect(parsed.data.trades[0].commissionPpm).toBe(250);
    expect(parsed.data.trades[0].stampDutyPpm).toBe(500);
    expect(parsed.data.openingPositions[0].costMilli).toBe(4_072_000);
    expect(parsed.data.feePresets[0].minCommissionCent).toBe(500);
    expect(parsed.data.feePresets[0].commissionPpm).toBe(250);
  });
});

describe("backup rejection", () => {
  const valid = buildBackupJson(sampleData, instruments, EXPORTED_AT);

  it("rejects malformed JSON", () => {
    expect(() => parseBackupJson("{not json", instruments)).toThrow(/JSON/);
  });

  it("rejects a different app", () => {
    const raw = parseRaw(valid);
    (raw as unknown as { app: string }).app = "other-app";
    expect(() => parseBackupJson(JSON.stringify(raw), instruments)).toThrow(/stock-app/);
  });

  it("rejects an unsupported format version", () => {
    const raw = parseRaw(valid);
    (raw as unknown as { formatVersion: number }).formatVersion = 2;
    expect(() => parseBackupJson(JSON.stringify(raw), instruments)).toThrow(/版本/);
  });

  it("rejects a missing or mismatched checksum", () => {
    const raw = parseRaw(valid);
    raw.data.trades[0].quantity = 999;
    expect(() => parseBackupJson(JSON.stringify(raw), instruments)).toThrow(/校验和/);

    const missing = parseRaw(valid) as unknown as Record<string, unknown>;
    delete missing.checksum;
    expect(() => parseBackupJson(JSON.stringify(missing), instruments)).toThrow(/校验和/);
  });

  it("rejects structurally invalid data even with a valid checksum", () => {
    const raw = parseRaw(valid);
    (raw.data as unknown as { trades: unknown[] }).trades = [{ id: "x" }];
    expect(() => parseBackupJson(resign(raw), instruments)).toThrow();
  });

  it("rejects duplicate ids and index trades", () => {
    const raw = parseRaw(valid);
    raw.data.trades = [
      stockTrade({ id: "dup" }) as unknown as BackupData["trades"][number],
      stockTrade({ id: "dup" }) as unknown as BackupData["trades"][number],
    ];
    expect(() => parseBackupJson(resign(raw), instruments)).toThrow(/重复/);

    const indexInstruments: Instrument[] = [
      ...instruments,
      {
        id: "sh000001",
        market: "sh",
        code: "000001",
        kind: "index",
        name: "上证指数",
        pinyin: "shangzhengzhishu",
        pinyinInitials: "szzs",
        secid: "1.000001",
        priceDecimals: 2,
      },
    ];
    const withIndex = parseRaw(valid);
    withIndex.data.trades = [
      stockTrade({ instrumentId: "sh000001" }) as unknown as BackupData["trades"][number],
    ];
    expect(() =>
      parseBackupJson(resign(withIndex), indexInstruments),
    ).toThrow(/指数不能记交易/);
  });
});

describe("backup price precision", () => {
  it("rounds half up to the instrument precision and warns", () => {
    const raw = parseRaw(buildBackupJson(sampleData, instruments, EXPORTED_AT));
    raw.data.trades = [
      stockTrade({ price: "10.125" }) as unknown as BackupData["trades"][number],
    ];
    const parsed = parseBackupJson(resign(raw), instruments);
    expect(parsed.data.trades[0].priceMilli).toBe(10_130);
    expect(parsed.warnings).toHaveLength(1);
    expect(parsed.warnings[0]).toContain("10.125");
    expect(parsed.warnings[0]).toContain("10.13");
    expect(parsed.warnings[0]).toContain("2 位小数");
    expect(parsed.warningTotal).toBe(1);
  });

  it("rounds half up at ETF precision", () => {
    const raw = parseRaw(buildBackupJson(sampleData, instruments, EXPORTED_AT));
    raw.data.trades = [
      stockTrade({ instrumentId: "sh510300", price: "4.0674" }) as unknown as BackupData["trades"][number],
    ];
    const parsed = parseBackupJson(resign(raw), instruments);
    expect(parsed.data.trades[0].priceMilli).toBe(4_067);
    expect(parsed.warnings).toHaveLength(1);
    expect(parsed.warnings[0]).toContain("3 位小数");
  });

  it("does not warn when the price fits the precision", () => {
    const raw = parseRaw(buildBackupJson(sampleData, instruments, EXPORTED_AT));
    raw.data.trades = [stockTrade({ price: "10.12" }) as unknown as BackupData["trades"][number]];
    const parsed = parseBackupJson(resign(raw), instruments);
    expect(parsed.data.trades[0].priceMilli).toBe(10_120);
    expect(parsed.warnings).toEqual([]);
    expect(parsed.warningTotal).toBe(0);
  });

  it("lists at most 20 warnings without blocking the restore", () => {
    const raw = parseRaw(buildBackupJson(sampleData, instruments, EXPORTED_AT));
    raw.data.trades = Array.from({ length: 25 }, (_, index) =>
      stockTrade({ id: `s${index}`, price: "10.123" }) as unknown as BackupData["trades"][number],
    );
    const parsed = parseBackupJson(resign(raw), instruments);
    expect(parsed.data.trades).toHaveLength(25);
    expect(parsed.warnings).toHaveLength(20);
    expect(parsed.warningTotal).toBe(25);
    expect(parsed.data.trades.every((trade) => trade.priceMilli === 10_120)).toBe(true);
  });
});

describe("backup normalization", () => {
  it("clamps polling settings and guarantees a default fee preset", () => {
    const raw = parseRaw(buildBackupJson(sampleData, instruments, EXPORTED_AT));
    raw.data.polling = { enabled: false, intervalMs: 1 };
    raw.data.feePresets = raw.data.feePresets.map((preset) => ({
      ...preset,
      isDefault: false,
    }));
    const parsed = parseBackupJson(resign(raw), instruments);
    expect(parsed.data.polling).toEqual({ enabled: false, intervalMs: 3000 });
    expect(parsed.data.feePresets.some((preset) => preset.isDefault)).toBe(true);
  });

  it("reports an empty trade list without a date range", () => {
    const raw = parseRaw(buildBackupJson(sampleData, instruments, EXPORTED_AT));
    raw.data.trades = [];
    const parsed = parseBackupJson(resign(raw), instruments);
    expect(parsed.summary.trades).toBe(0);
    expect(parsed.summary.earliestTradeAt).toBeNull();
    expect(parsed.summary.latestTradeAt).toBeNull();
  });
});
