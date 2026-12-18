import type { Instrument, OpeningPosition, Trade } from "../domain/types";
import { APP_VERSION } from "../domain/backup";
import { tencentError } from "./errors";
import {
  deletedFieldValues,
  openingFieldValues,
  parseRemoteOpenings,
  parseRemoteTrades,
  tradeFieldValues,
  type MirrorFieldValues,
  type MirrorMapping,
  type TencentRemoteRecord,
} from "./mirror";
import {
  TENCENT_TABLES,
  validateTableFields,
  type RemoteField,
  type TableValidationResult,
  type TencentTableSpec,
} from "./schema";
import type { TencentRecordUpdate, TencentSheetRecords } from "./client";

export type { TencentSheetRecords };

export interface PendingMirrorDelete {
  entityType: "trade" | "opening";
  entityId: string;
}

export const TENCENT_PENDING_DELETES_KEY = "tencentPendingDeletes";

export function pendingDeleteKey(deletion: PendingMirrorDelete): string {
  return `${deletion.entityType}:${deletion.entityId}`;
}

export function normalizePendingDeletes(value: unknown): PendingMirrorDelete[] {
  if (!Array.isArray(value)) return [];
  const result: PendingMirrorDelete[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    if (typeof item !== "object" || item === null) continue;
    const record = item as Record<string, unknown>;
    const entityType = record.entityType;
    const entityId = typeof record.entityId === "string" ? record.entityId.trim() : "";
    if (entityType !== "trade" && entityType !== "opening") continue;
    if (!entityId) continue;
    const key = `${entityType}:${entityId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    result.push({ entityType, entityId });
  }
  return result;
}

export interface MirrorSyncClient {
  validateFields(
    fileId: string,
    sheetId: string,
    spec: TencentTableSpec,
  ): Promise<TableValidationResult>;
  addRecords(
    fileId: string,
    sheetId: string,
    records: MirrorFieldValues[],
  ): Promise<string[]>;
  updateRecords(
    fileId: string,
    sheetId: string,
    updates: TencentRecordUpdate[],
  ): Promise<void>;
  upsertMetaRows(
    fileId: string,
    sheetId: string,
    rows: Record<string, string>,
  ): Promise<void>;
}

export interface MirrorReadClient {
  listAllRecords(fileId: string, sheetId: string): Promise<TencentSheetRecords>;
}

export interface MirrorPushInput {
  fileId: string;
  tradesSheetId: string;
  openingsSheetId: string;
  metaSheetId?: string;
  pendingTrades: Trade[];
  pendingOpenings: OpeningPosition[];
  deletions: PendingMirrorDelete[];
  mirrorIds: Map<string, string>;
  now: number;
}

export interface MirrorPushOutcome {
  counts: { trades: number; openings: number; deleted: number };
  addedMappings: MirrorMapping[];
  removedMappingIds: string[];
  resolvedDeletions: PendingMirrorDelete[];
}

export interface MirrorPushHooks {
  /** 每批新增记录拿到远端 record id 后立即回调，便于调用方立刻持久化映射避免重复行。 */
  onMappingsAdded?(mappings: MirrorMapping[]): Promise<void> | void;
}

export const TENCENT_MIRROR_SCHEMA_VERSION = "1";

export async function pushMirror(
  client: MirrorSyncClient,
  input: MirrorPushInput,
  hooks: MirrorPushHooks = {},
): Promise<MirrorPushOutcome> {
  const mirrorIds = new Map(input.mirrorIds);
  const addedMappings: MirrorMapping[] = [];
  const removedMappingIds: string[] = [];
  const resolvedDeletions: PendingMirrorDelete[] = [];
  let trades = 0;
  let openings = 0;
  let deleted = 0;

  if (input.pendingTrades.length > 0) {
    trades = await pushPendingSheet(
      client,
      input.fileId,
      input.tradesSheetId,
      TENCENT_TABLES.trades,
      input.pendingTrades,
      tradeFieldValues,
      mirrorIds,
      addedMappings,
      hooks,
    );
  }

  if (input.pendingOpenings.length > 0) {
    openings = await pushPendingSheet(
      client,
      input.fileId,
      input.openingsSheetId,
      TENCENT_TABLES.openings,
      input.pendingOpenings,
      openingFieldValues,
      mirrorIds,
      addedMappings,
      hooks,
    );
  }

  const seenDeletions = new Set<string>();
  const tradeDeletes: TencentRecordUpdate[] = [];
  const openingDeletes: TencentRecordUpdate[] = [];
  const pendingResolved: PendingMirrorDelete[] = [];
  const pendingRemovedIds: string[] = [];
  for (const deletion of input.deletions) {
    const key = pendingDeleteKey(deletion);
    if (seenDeletions.has(key)) continue;
    seenDeletions.add(key);
    const recordId = mirrorIds.get(deletion.entityId);
    if (recordId) {
      const update: TencentRecordUpdate = {
        recordId,
        fieldValues: deletedFieldValues(),
      };
      if (deletion.entityType === "trade") tradeDeletes.push(update);
      else openingDeletes.push(update);
      pendingRemovedIds.push(deletion.entityId);
    }
    pendingResolved.push(deletion);
  }
  if (tradeDeletes.length > 0) {
    await client.updateRecords(input.fileId, input.tradesSheetId, tradeDeletes);
  }
  if (openingDeletes.length > 0) {
    await client.updateRecords(input.fileId, input.openingsSheetId, openingDeletes);
  }
  for (const entityId of pendingRemovedIds) {
    mirrorIds.delete(entityId);
  }
  removedMappingIds.push(...pendingRemovedIds);
  resolvedDeletions.push(...pendingResolved);
  deleted = tradeDeletes.length + openingDeletes.length;

  if (input.metaSheetId) {
    await client.upsertMetaRows(input.fileId, input.metaSheetId, {
      schema_version: TENCENT_MIRROR_SCHEMA_VERSION,
      last_sync_at: String(input.now),
      app_version: APP_VERSION,
    });
  }

  return {
    counts: { trades, openings, deleted },
    addedMappings,
    removedMappingIds,
    resolvedDeletions,
  };
}

async function pushPendingSheet<T extends { id: string }>(
  client: MirrorSyncClient,
  fileId: string,
  sheetId: string,
  spec: TencentTableSpec,
  pending: T[],
  toFieldValues: (entity: T) => MirrorFieldValues,
  mirrorIds: Map<string, string>,
  addedMappings: MirrorMapping[],
  hooks: MirrorPushHooks,
): Promise<number> {
  await requireValidFields(client, fileId, sheetId, spec);
  const creates: T[] = [];
  const updates: TencentRecordUpdate[] = [];
  for (const entity of pending) {
    const recordId = mirrorIds.get(entity.id);
    if (recordId) {
      updates.push({ recordId, fieldValues: toFieldValues(entity) });
    } else {
      creates.push(entity);
    }
  }
  if (updates.length > 0) {
    await client.updateRecords(fileId, sheetId, updates);
  }
  if (creates.length > 0) {
    const recordIds = await client.addRecords(
      fileId,
      sheetId,
      creates.map(toFieldValues),
    );
    if (recordIds.length !== creates.length) {
      throw tencentError("invalid-response", "add_records 返回记录数量不一致");
    }
    const newMappings: MirrorMapping[] = [];
    creates.forEach((entity, index) => {
      const recordId = recordIds[index];
      if (!recordId) {
        throw tencentError("invalid-response", "add_records 未返回 record_id");
      }
      mirrorIds.set(entity.id, recordId);
      const mapping = { entityId: entity.id, remoteRecordId: recordId };
      newMappings.push(mapping);
      addedMappings.push(mapping);
    });
    await hooks.onMappingsAdded?.(newMappings);
  }
  return updates.length + creates.length;
}

async function requireValidFields(
  client: MirrorSyncClient,
  fileId: string,
  sheetId: string,
  spec: TencentTableSpec,
): Promise<void> {
  const validation = await client.validateFields(fileId, sheetId, spec);
  if (!validation.ok) {
    throw tencentError("schema", validation.issues.join("；"));
  }
}

export interface MirrorSnapshotOptions {
  fileId: string;
  tradesSheetId: string;
  openingsSheetId: string;
  instruments: Iterable<Instrument>;
}

export interface MirrorSnapshot {
  trades: Trade[];
  openingPositions: OpeningPosition[];
  mappings: MirrorMapping[];
  warnings: string[];
  warningTotal: number;
  fetchedAt: number;
}

export async function fetchMirrorSnapshot(
  client: MirrorReadClient,
  options: MirrorSnapshotOptions,
  now: number = Date.now(),
): Promise<MirrorSnapshot> {
  const tradeSheet = await client.listAllRecords(
    options.fileId,
    options.tradesSheetId,
  );
  const tradesValidation = validateTableFields(
    TENCENT_TABLES.trades,
    tradeSheet.fields,
  );
  if (!tradesValidation.ok) {
    throw tencentError("schema", tradesValidation.issues.join("；"));
  }
  const openingSheet = await client.listAllRecords(
    options.fileId,
    options.openingsSheetId,
  );
  const openingsValidation = validateTableFields(
    TENCENT_TABLES.openings,
    openingSheet.fields,
  );
  if (!openingsValidation.ok) {
    throw tencentError("schema", openingsValidation.issues.join("；"));
  }
  const trades = parseRemoteTrades(tradeSheet.records, options.instruments);
  const openings = parseRemoteOpenings(
    openingSheet.records,
    options.instruments,
  );
  return {
    trades: trades.records,
    openingPositions: openings.records,
    mappings: [...trades.mappings, ...openings.mappings],
    warnings: [...trades.warnings, ...openings.warnings],
    warningTotal: trades.warningTotal + openings.warningTotal,
    fetchedAt: now,
  };
}

export type { RemoteField, TencentRemoteRecord };
