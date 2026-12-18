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
import {
  DEFAULT_GIST_SETTINGS,
  DEFAULT_POLLING,
  DEFAULT_TENCENT_SETTINGS,
} from "../domain/types";
import { buildBackupJson } from "../domain/backup";
import { deriveAllPositions, isBackfilled, latestOpeningByInstrument, type PositionState } from "../domain/positions";
import { mergeQuoteSnapshots, type QuoteSnapshot, type QuoteSource } from "../domain/quotes";
import { canManualRefresh, normalizePolling } from "../domain/polling";
import type { PollingState, PollingStatus } from "../quotes/poller";
import { createDefaultQuoteService, type QuoteService } from "../quotes/service";
import { GistBackupScheduler } from "../gist/auto-backup";
import {
  createDefaultGistClient,
  GistClient,
  redactToken,
} from "../gist/client";
import { normalizeGistSettings } from "../domain/gist";
import { normalizeTencentSettings } from "../domain/tencent";
import {
  createDefaultTencentClient,
  TencentDocsClient,
  type TencentConnectionInfo,
  type TencentEnsureTablesResult,
  type TencentProbeResult,
  type TencentTableRole,
} from "../tencent/client";
import type { TableValidationResult } from "../tencent/schema";
import { TENCENT_TABLES } from "../tencent/schema";
import { tencentError } from "../tencent/errors";
import {
  deleteTradeRecord,
  loadAppData,
  loadGistSettings,
  loadInstruments,
  loadMetaValue,
  loadTencentSettings,
  replaceAllData,
  saveFeePresets,
  saveGistSettings as persistGistSettings,
  saveMetaValue,
  saveOpening,
  savePolling,
  saveTencentSettings as persistTencentSettings,
  saveTrade,
} from "../storage/repos";
import { openDb } from "../storage/db";
import { deleteOpeningRecord, deleteWatchlist, saveWatchlist } from "../storage/repos";

type Listener = (scope: EmitScope) => void;

export type EmitScope = "data" | "quotes" | "gist" | "tencent" | "backup";

export function newId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `id-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

export class AppStore {
  private db!: IDBDatabase;
  data!: AppData;
  instruments: Instrument[] = [];
  instrumentsSource = "";
  instrumentsGeneratedAt = "";
  instrumentsError = "";
  quotes = new Map<string, QuoteSnapshot>();
  quoteLoading = false;
  quoteError = "";
  quoteLastSuccessAt: number | null = null;
  quoteActiveSource: QuoteSource | null = null;
  legacyCharsetUnsupported = false;
  pollingStatus: PollingStatus = "paused";
  quoteMayBeClosed = false;
  lastBackupAt: number | null = null;
  gistSettings: GistSettings = { ...DEFAULT_GIST_SETTINGS };
  lastGistBackupAt: number | null = null;
  lastGistError = "";
  gistBusy = false;
  tencentSettings: TencentSettings = { ...DEFAULT_TENCENT_SETTINGS };
  private lastManualRefreshAt: number | null = null;
  private quoteInFlight: Promise<boolean> | null = null;
  private quoteService: QuoteService | null = null;
  private gistClient: GistClient | null = null;
  private gistScheduler: GistBackupScheduler | null = null;
  private tencentClient: TencentDocsClient | null = null;
  private tencentClientToken = "";
  private instrumentMap = new Map<string, Instrument>();
  private listeners = new Set<Listener>();

  async init(): Promise<void> {
    this.db = await openDb();
    this.data = await loadAppData(this.db);
    this.lastBackupAt =
      (await loadMetaValue<number>(this.db, "lastBackupAt")) ?? null;
    this.gistSettings = await loadGistSettings(this.db);
    this.lastGistBackupAt =
      (await loadMetaValue<number>(this.db, "lastGistBackupAt")) ?? null;
    this.lastGistError =
      (await loadMetaValue<string>(this.db, "lastGistError")) ?? "";
    this.gistScheduler = new GistBackupScheduler({
      env: {
        setTimeout: (callback, ms) => window.setTimeout(callback, ms),
        clearTimeout: (handle) => window.clearTimeout(handle as number),
      },
      getSettings: () => this.gistSettings,
      runBackup: () => this.pushGistBackup(),
    });
    this.gistScheduler.start();
    this.tencentSettings = await loadTencentSettings(this.db);
    this.subscribe((scope) => {
      if (scope === "data") this.gistScheduler?.onDataChange();
    });
    this.quoteService = createDefaultQuoteService();
    this.legacyCharsetUnsupported =
      this.quoteService.legacyCharsetUnsupported;
    try {
      const payload = await loadInstruments();
      this.instruments = payload.instruments;
      this.instrumentsSource = payload.source;
      this.instrumentsGeneratedAt = payload.generatedAt;
      this.instrumentMap = new Map(
        payload.instruments.map((instrument) => [instrument.id, instrument]),
      );
    } catch (error) {
      this.instrumentsError =
        error instanceof Error ? error.message : "代码表加载失败";
    }
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(scope: EmitScope = "data"): void {
    for (const listener of this.listeners) listener(scope);
  }

  get isSeedInstruments(): boolean {
    return this.instruments.length < 1000;
  }

  getInstrument(id: string): Instrument | undefined {
    return this.instrumentMap.get(id);
  }

  getQuote(instrumentId: string): QuoteSnapshot | undefined {
    return this.quotes.get(instrumentId);
  }

  quoteInstrumentIds(): string[] {
    const ids: string[] = [];
    const seen = new Set<string>();
    const add = (id: string): void => {
      if (seen.has(id)) return;
      if (!this.getInstrument(id)) return;
      seen.add(id);
      ids.push(id);
    };
    for (const position of this.getPositions()) add(position.instrumentId);
    for (const item of this.data.watchlist) add(item.instrumentId);
    return ids;
  }

  latestQuoteAt(ids: string[]): number | null {
    let latest: number | null = null;
    for (const id of ids) {
      const quoteAt = this.quotes.get(id)?.quoteAt;
      if (quoteAt !== null && quoteAt !== undefined) {
        if (latest === null || quoteAt > latest) latest = quoteAt;
      }
    }
    return latest;
  }

  setPollingState(state: PollingState): void {
    if (
      this.pollingStatus === state.status &&
      this.quoteMayBeClosed === state.maybeClosed
    ) {
      return;
    }
    this.pollingStatus = state.status;
    this.quoteMayBeClosed = state.maybeClosed;
    this.emit("quotes");
  }

  refreshQuotes(instrumentIds: string[]): Promise<boolean> {
    if (this.quoteInFlight) return Promise.resolve(false);
    const instruments: Instrument[] = [];
    const seen = new Set<string>();
    for (const id of instrumentIds) {
      if (seen.has(id)) continue;
      seen.add(id);
      const instrument = this.getInstrument(id);
      if (instrument) instruments.push(instrument);
    }
    if (instruments.length === 0) return Promise.resolve(false);
    const run = this.fetchQuotes(instruments);
    this.quoteInFlight = run;
    return run.finally(() => {
      if (this.quoteInFlight === run) this.quoteInFlight = null;
    });
  }

  private async fetchQuotes(instruments: Instrument[]): Promise<boolean> {
    this.quoteLoading = true;
    this.emit("quotes");
    try {
      const service =
        this.quoteService ?? (this.quoteService = createDefaultQuoteService());
      const result = await service.refresh(instruments);
      const ids = instruments.map((instrument) => instrument.id);
      this.legacyCharsetUnsupported = service.legacyCharsetUnsupported;
      this.quoteActiveSource = service.activeSource;
      if (result.ok) {
        this.quotes = mergeQuoteSnapshots(this.quotes, ids, result.quotes);
        this.quoteError = "";
        this.quoteLastSuccessAt = Date.now();
        return true;
      }
      // All sources failed: keep cached snapshots and mark them stale.
      this.quotes = mergeQuoteSnapshots(this.quotes, ids, new Map());
      this.quoteError = result.error || "行情请求失败";
      return false;
    } catch (error) {
      this.quoteError =
        error instanceof Error ? error.message : "行情请求失败";
      return false;
    } finally {
      this.quoteLoading = false;
      this.emit("quotes");
    }
  }

  async manualRefreshQuotes(instrumentIds: string[]): Promise<void> {
    const now = Date.now();
    if (!canManualRefresh(this.lastManualRefreshAt, now)) return;
    this.lastManualRefreshAt = now;
    if (this.quoteInFlight) await this.quoteInFlight;
    await this.refreshQuotes(instrumentIds);
  }

  instrumentName(id: string): string {
    return this.getInstrument(id)?.name ?? id;
  }

  getFeePreset(id: string): FeePreset | undefined {
    return this.data.feePresets.find((preset) => preset.id === id);
  }

  getDefaultFeePreset(): FeePreset {
    return (
      this.data.feePresets.find((preset) => preset.isDefault) ??
      this.data.feePresets[0] ?? {
        id: "default",
        name: "默认",
        minCommissionCent: 500,
        commissionPpm: 250,
        stampDutyPpm: 500,
        isDefault: true,
      }
    );
  }

  getTradesFor(instrumentId: string): Trade[] {
    return this.data.trades
      .filter((trade) => trade.instrumentId === instrumentId)
      .sort((a, b) => b.tradedAt - a.tradedAt);
  }

  getOpeningFor(instrumentId: string): OpeningPosition | undefined {
    return latestOpeningByInstrument(this.data.openingPositions).get(instrumentId);
  }

  getPositionFor(instrumentId: string): PositionState | undefined {
    return deriveAllPositions(this.data.trades, this.data.openingPositions).find(
      (position) => position.instrumentId === instrumentId,
    );
  }

  getPositions(): PositionState[] {
    return deriveAllPositions(this.data.trades, this.data.openingPositions);
  }

  isTradeBackfilled(trade: Trade): boolean {
    return isBackfilled(trade, this.getOpeningFor(trade.instrumentId));
  }

  async addTrade(trade: Trade): Promise<void> {
    this.data.trades.push(trade);
    await saveTrade(this.db, trade);
    this.emit();
  }

  async updateTrade(trade: Trade): Promise<void> {
    const index = this.data.trades.findIndex((item) => item.id === trade.id);
    if (index >= 0) this.data.trades[index] = trade;
    else this.data.trades.push(trade);
    await saveTrade(this.db, trade);
    this.emit();
  }

  async deleteTrade(id: string): Promise<void> {
    this.data.trades = this.data.trades.filter((trade) => trade.id !== id);
    await deleteTradeRecord(this.db, id);
    this.emit();
  }

  async upsertOpening(opening: OpeningPosition): Promise<void> {
    const index = this.data.openingPositions.findIndex(
      (item) => item.id === opening.id,
    );
    if (index >= 0) this.data.openingPositions[index] = opening;
    else this.data.openingPositions.push(opening);
    await saveOpening(this.db, opening);
    this.emit();
  }

  async removeOpening(id: string): Promise<void> {
    this.data.openingPositions = this.data.openingPositions.filter(
      (opening) => opening.id !== id,
    );
    await deleteOpeningRecord(this.db, id);
    this.emit();
  }

  async toggleWatchlist(instrumentId: string): Promise<void> {
    const existing = this.data.watchlist.find(
      (item) => item.instrumentId === instrumentId,
    );
    if (existing) {
      this.data.watchlist = this.data.watchlist.filter(
        (item) => item.instrumentId !== instrumentId,
      );
      await deleteWatchlist(this.db, instrumentId);
    } else {
      const item: WatchlistItem = {
        instrumentId,
        addedAt: Date.now(),
        sortOrder: this.data.watchlist.length,
      };
      this.data.watchlist.push(item);
      await saveWatchlist(this.db, item);
    }
    this.emit();
  }

  isInWatchlist(instrumentId: string): boolean {
    return this.data.watchlist.some(
      (item) => item.instrumentId === instrumentId,
    );
  }

  async saveFeePresets(presets: FeePreset[]): Promise<void> {
    if (presets.length === 0) throw new Error("至少保留一条费用预设");
    if (!presets.some((preset) => preset.isDefault)) {
      presets = presets.map((preset, index) => ({
        ...preset,
        isDefault: index === 0,
      }));
    }
    this.data.feePresets = presets;
    await saveFeePresets(this.db, presets);
    this.emit();
  }

  async savePolling(polling: PollingSettings): Promise<void> {
    const normalized = normalizePolling(polling);
    this.data.polling = normalized;
    await savePolling(this.db, normalized);
    this.emit();
  }

  async markBackupDone(at = Date.now()): Promise<void> {
    this.lastBackupAt = at;
    await saveMetaValue(this.db, "lastBackupAt", at);
    this.emit("backup");
  }

  private getGistClient(): GistClient {
    return (this.gistClient ??= createDefaultGistClient());
  }

  async saveGistSettings(settings: GistSettings): Promise<void> {
    const normalized = normalizeGistSettings(settings);
    if (normalized.enabled && !normalized.token) {
      throw new Error("启用自动备份需要填写 PAT（需要 gist 权限）");
    }
    this.gistSettings = normalized;
    await persistGistSettings(this.db, normalized);
    this.gistScheduler?.onSettingsChange();
    this.emit("gist");
  }

  async backupToGistNow(): Promise<boolean> {
    if (!this.gistSettings.token) {
      this.lastGistError = "请先填写 GitHub PAT";
      this.emit("gist");
      return false;
    }
    if (!this.gistScheduler) return false;
    await this.gistScheduler.backupNow();
    return this.lastGistError === "";
  }

  async fetchGistBackup(): Promise<string> {
    const token = this.gistSettings.token;
    if (!token) throw new Error("请先填写 GitHub PAT");
    const gistId = this.gistSettings.gistId;
    if (!gistId) throw new Error("还没有 Gist ID，请先完成一次备份");
    try {
      return await this.getGistClient().fetch({ token, gistId });
    } catch (error) {
      const raw = error instanceof Error ? error.message : String(error);
      throw new Error(redactToken(raw, token) || "从 Gist 读取失败");
    }
  }

  private async pushGistBackup(): Promise<boolean> {
    const token = this.gistSettings.token;
    if (!token) {
      this.lastGistError = "请先填写 GitHub PAT";
      try {
        await saveMetaValue(this.db, "lastGistError", this.lastGistError);
      } catch {
        // 本地存储失败不影响后续使用。
      }
      this.emit("gist");
      return false;
    }
    this.gistBusy = true;
    this.emit("gist");
    const exportedAt = Date.now();
    let gistId: string;
    try {
      const json = buildBackupJson(this.data, this.instruments, exportedAt);
      const result = await this.getGistClient().push({
        token,
        gistId: this.gistSettings.gistId,
        content: json,
      });
      gistId = result.gistId;
    } catch (error) {
      const raw = error instanceof Error ? error.message : String(error);
      this.lastGistError = redactToken(raw, token) || "GitHub 备份失败";
      try {
        await saveMetaValue(this.db, "lastGistError", this.lastGistError);
      } catch {
        // 本地存储失败不影响后续使用。
      }
      this.gistBusy = false;
      this.emit("gist");
      return false;
    }
    try {
      if (gistId && gistId !== this.gistSettings.gistId) {
        this.gistSettings = { ...this.gistSettings, gistId };
        await persistGistSettings(this.db, this.gistSettings);
      }
      this.lastGistBackupAt = exportedAt;
      this.lastGistError = "";
      await Promise.all([
        saveMetaValue(this.db, "lastGistBackupAt", exportedAt),
        saveMetaValue(this.db, "lastGistError", ""),
      ]);
      return true;
    } finally {
      this.gistBusy = false;
      this.emit("gist");
    }
  }

  async saveTencentSettings(settings: TencentSettings): Promise<void> {
    const normalized = normalizeTencentSettings(settings);
    if (normalized.enabled && !normalized.token) {
      throw new Error("启用腾讯文档镜像需要填写 MCP token");
    }
    this.tencentSettings = normalized;
    await persistTencentSettings(this.db, normalized);
    this.emit("tencent");
  }

  private getTencentClient(): TencentDocsClient {
    const token = this.tencentSettings.token?.trim() ?? "";
    if (!this.tencentClient || this.tencentClientToken !== token) {
      this.tencentClient = createDefaultTencentClient(token);
      this.tencentClientToken = token;
    }
    return this.tencentClient;
  }

  private requireTencentField(value: string | undefined, label: string): string {
    const trimmed = value?.trim() ?? "";
    if (!trimmed) throw tencentError("config", `请先填写${label}`);
    return trimmed;
  }

  async testTencentConnection(): Promise<TencentConnectionInfo> {
    this.requireTencentField(this.tencentSettings.token, "腾讯文档 MCP token");
    return this.getTencentClient().testConnection();
  }

  async discoverTencentTables(): Promise<TencentEnsureTablesResult> {
    const fileId = this.requireTencentField(
      this.tencentSettings.fileId,
      "腾讯文档文件 ID（fileId）",
    );
    const result = await this.getTencentClient().ensureTables(fileId);
    const next: TencentSettings = {
      ...this.tencentSettings,
      fileId,
      tradesSheetId: result.tables.trades.sheetId,
      openingsSheetId: result.tables.openings.sheetId,
      metaSheetId: result.tables.meta.sheetId,
    };
    this.tencentSettings = normalizeTencentSettings(next);
    await persistTencentSettings(this.db, this.tencentSettings);
    this.emit("tencent");
    return result;
  }

  async validateTencentFields(): Promise<
    Record<TencentTableRole, TableValidationResult>
  > {
    const fileId = this.requireTencentField(
      this.tencentSettings.fileId,
      "腾讯文档文件 ID（fileId）",
    );
    const client = this.getTencentClient();
    const sheets: Record<TencentTableRole, string> = {
      trades: this.requireTencentField(
        this.tencentSettings.tradesSheetId,
        "stock_trades 表 ID",
      ),
      openings: this.requireTencentField(
        this.tencentSettings.openingsSheetId,
        "stock_openings 表 ID",
      ),
      meta: this.requireTencentField(
        this.tencentSettings.metaSheetId,
        "stock_meta 表 ID",
      ),
    };
    const result = {} as Record<TencentTableRole, TableValidationResult>;
    for (const role of ["trades", "openings", "meta"] as const) {
      result[role] = await client.validateFields(
        fileId,
        sheets[role],
        TENCENT_TABLES[role],
      );
    }
    return result;
  }

  async runTencentProbe(): Promise<TencentProbeResult> {
    const fileId = this.requireTencentField(
      this.tencentSettings.fileId,
      "腾讯文档文件 ID（fileId）",
    );
    const tradesSheetId = this.requireTencentField(
      this.tencentSettings.tradesSheetId,
      "stock_trades 表 ID",
    );
    return this.getTencentClient().probe(fileId, tradesSheetId);
  }

  async restoreBackup(data: AppData): Promise<void> {
    await replaceAllData(this.db, data);
    this.data = await loadAppData(this.db);
    this.lastBackupAt = null;
    this.gistSettings = { ...DEFAULT_GIST_SETTINGS };
    this.lastGistBackupAt = null;
    this.lastGistError = "";
    this.gistScheduler?.onSettingsChange();
    this.tencentSettings = { ...DEFAULT_TENCENT_SETTINGS };
    this.tencentClient = null;
    this.tencentClientToken = "";
    this.emit("tencent");
    this.emit("data");
  }

  async bulkRecalculateFees(ids: string[], preset: FeePreset): Promise<void> {
    const selected = new Set(ids);
    const updated = this.data.trades.map((trade) => {
      if (!selected.has(trade.id)) return trade;
      return {
        ...trade,
        minCommissionCent: preset.minCommissionCent,
        commissionPpm: preset.commissionPpm,
        stampDutyPpm: preset.stampDutyPpm,
        updatedAt: Date.now(),
      };
    });
    this.data.trades = updated;
    await Promise.all(
      updated.filter((trade) => selected.has(trade.id)).map((trade) => saveTrade(this.db, trade)),
    );
    this.emit();
  }
}

export { DEFAULT_POLLING };
