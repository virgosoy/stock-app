export type InstrumentKind = "stock" | "etf" | "index";
export type Market = "sh" | "sz";
export type Side = "buy" | "sell";
export type SyncState = "local" | "pending" | "synced";

export interface Instrument {
  id: string;
  market: Market;
  code: string;
  kind: InstrumentKind;
  name: string;
  pinyin: string;
  pinyinInitials: string;
  secid: string;
  priceDecimals: 2 | 3;
}

export interface Trade {
  id: string;
  instrumentId: string;
  side: Side;
  tradedAt: number;
  priceMilli: number;
  quantity: number;
  minCommissionCent: number;
  commissionPpm: number;
  stampDutyPpm: number;
  account?: string;
  rationale?: string;
  tags: string[];
  note?: string;
  createdAt: number;
  updatedAt: number;
  syncState: SyncState;
}

export interface OpeningPosition {
  id: string;
  instrumentId: string;
  effectiveAt: number;
  quantity: number;
  costMilli: number;
  note?: string;
  createdAt: number;
  updatedAt: number;
  syncState: SyncState;
}

export interface WatchlistItem {
  instrumentId: string;
  addedAt: number;
  sortOrder: number;
}

export interface FeePreset {
  id: string;
  name: string;
  minCommissionCent: number;
  commissionPpm: number;
  stampDutyPpm: number;
  isDefault: boolean;
}

export interface PollingSettings {
  enabled: boolean;
  intervalMs: number;
}

export interface GistSettings {
  enabled: boolean;
  token?: string;
  gistId?: string;
}

export const DEFAULT_GIST_SETTINGS: GistSettings = {
  enabled: false,
};

export interface TencentSettings {
  enabled: boolean;
  token?: string;
  fileId?: string;
  tradesSheetId?: string;
  openingsSheetId?: string;
  metaSheetId?: string;
}

export const DEFAULT_TENCENT_SETTINGS: TencentSettings = {
  enabled: false,
};

export interface AppData {
  trades: Trade[];
  openingPositions: OpeningPosition[];
  watchlist: WatchlistItem[];
  feePresets: FeePreset[];
  polling: PollingSettings;
}

export interface FeeParams {
  minCommissionCent: number;
  commissionPpm: number;
  stampDutyPpm: number;
}

export const DEFAULT_FEE_PARAMS: FeeParams = {
  minCommissionCent: 500,
  commissionPpm: 250,
  stampDutyPpm: 500,
};

export const DEFAULT_POLLING: PollingSettings = {
  enabled: true,
  intervalMs: 5000,
};
