import type {
  FeePreset,
  OpeningPosition,
  PollingSettings,
  Trade,
  WatchlistItem,
} from "../domain/types";

const DB_NAME = "stock-app";
const DB_VERSION = 1;

export interface SettingsRow {
  key: string;
  value: unknown;
}

export interface MetaRow {
  key: string;
  value: unknown;
}

export interface MirrorIdRow {
  entityId: string;
  remoteRecordId: string;
}

export function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains("trades")) {
        const store = db.createObjectStore("trades", { keyPath: "id" });
        store.createIndex("instrumentId", "instrumentId");
        store.createIndex("tradedAt", "tradedAt");
      }
      if (!db.objectStoreNames.contains("openingPositions")) {
        const store = db.createObjectStore("openingPositions", {
          keyPath: "id",
        });
        store.createIndex("instrumentId", "instrumentId");
      }
      if (!db.objectStoreNames.contains("watchlist")) {
        db.createObjectStore("watchlist", { keyPath: "instrumentId" });
      }
      if (!db.objectStoreNames.contains("settings")) {
        db.createObjectStore("settings", { keyPath: "key" });
      }
      if (!db.objectStoreNames.contains("meta")) {
        db.createObjectStore("meta", { keyPath: "key" });
      }
      if (!db.objectStoreNames.contains("mirrorIds")) {
        db.createObjectStore("mirrorIds", { keyPath: "entityId" });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("打开数据库失败"));
  });
}

function requestToPromise<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("数据库操作失败"));
  });
}

export async function getAll<T>(
  db: IDBDatabase,
  storeName: string,
): Promise<T[]> {
  const tx = db.transaction(storeName, "readonly");
  const store = tx.objectStore(storeName);
  return requestToPromise(store.getAll() as IDBRequest<T[]>);
}

export async function getOne<T>(
  db: IDBDatabase,
  storeName: string,
  key: IDBValidKey,
): Promise<T | undefined> {
  const tx = db.transaction(storeName, "readonly");
  const store = tx.objectStore(storeName);
  return requestToPromise(store.get(key) as IDBRequest<T | undefined>);
}

export async function putOne(
  db: IDBDatabase,
  storeName: string,
  value: unknown,
): Promise<void> {
  const tx = db.transaction(storeName, "readwrite");
  await requestToPromise(tx.objectStore(storeName).put(value));
}

export async function deleteOne(
  db: IDBDatabase,
  storeName: string,
  key: IDBValidKey,
): Promise<void> {
  const tx = db.transaction(storeName, "readwrite");
  await requestToPromise(tx.objectStore(storeName).delete(key));
}

export async function clearStore(
  db: IDBDatabase,
  storeName: string,
): Promise<void> {
  const tx = db.transaction(storeName, "readwrite");
  await requestToPromise(tx.objectStore(storeName).clear());
}

export type { Trade, OpeningPosition, WatchlistItem, FeePreset, PollingSettings };
