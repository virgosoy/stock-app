import type {
  AppData,
  FeePreset,
  Instrument,
  OpeningPosition,
  PollingSettings,
  Trade,
  WatchlistItem,
} from "../domain/types";
import { DEFAULT_POLLING } from "../domain/types";
import { deriveAllPositions, isBackfilled, latestOpeningByInstrument, type PositionState } from "../domain/positions";
import { mergeQuoteSnapshots, type QuoteSnapshot } from "../domain/quotes";
import { fetchEastmoneyQuotes } from "../quotes/eastmoney";
import { deleteTradeRecord, loadAppData, loadInstruments, saveFeePresets, saveOpening, savePolling, saveTrade } from "../storage/repos";
import { openDb } from "../storage/db";
import { deleteOpeningRecord, deleteWatchlist, saveWatchlist } from "../storage/repos";

type Listener = () => void;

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
  private instrumentMap = new Map<string, Instrument>();
  private listeners = new Set<Listener>();

  async init(): Promise<void> {
    this.db = await openDb();
    this.data = await loadAppData(this.db);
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

  private emit(): void {
    for (const listener of this.listeners) listener();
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

  async refreshQuotes(instrumentIds: string[]): Promise<void> {
    if (this.quoteLoading) return;
    const instruments: Instrument[] = [];
    const seen = new Set<string>();
    for (const id of instrumentIds) {
      if (seen.has(id)) continue;
      seen.add(id);
      const instrument = this.getInstrument(id);
      if (instrument) instruments.push(instrument);
    }
    if (instruments.length === 0) return;

    this.quoteLoading = true;
    this.emit();
    try {
      const fresh = await fetchEastmoneyQuotes(instruments);
      this.quotes = mergeQuoteSnapshots(
        this.quotes,
        instruments.map((instrument) => instrument.id),
        fresh,
      );
      this.quoteError = "";
      this.quoteLastSuccessAt = Date.now();
    } catch (error) {
      this.quoteError =
        error instanceof Error ? error.message : "行情请求失败";
    } finally {
      this.quoteLoading = false;
      this.emit();
    }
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
    this.data.polling = polling;
    await savePolling(this.db, polling);
    this.emit();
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
