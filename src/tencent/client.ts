import { McpError, McpSession, type McpTool } from "./mcp-client.mjs";
import {
  classifyTencentError,
  tencentError,
  TencentMcpError,
} from "./errors";
import {
  PROBE_EXPECTED,
  PROBE_TRADE_ID,
  TENCENT_TABLES,
  asRecord,
  buildFieldValueEntry,
  buildProbeFieldValues,
  normalizeRemoteField,
  numericValue,
  parseFieldValues,
  probeMatches,
  validateTableFields,
  type RemoteField,
  type TableValidationResult,
  type TencentTableSpec,
} from "./schema";
import type { MirrorFieldValues, TencentRemoteRecord } from "./mirror";
import {
  createDefaultMcpTransport,
  type McpTransport,
} from "./transport";
import { TENCENT_MCP_ENDPOINT } from "../domain/tencent";
import { APP_VERSION } from "../domain/backup";

const DEFAULT_CLIENT_INFO = { name: "stock-app", version: APP_VERSION } as const;
const LIST_FIELDS_PAGE_SIZE = 100;
const LIST_RECORDS_PAGE_SIZE = 100;
const RECORD_BATCH_SIZE = 100;
const MAX_PAGES = 50;
const MAX_RECORD_PAGES = 1000;

type ToolKey =
  | "list_tables"
  | "add_table"
  | "list_fields"
  | "list_records"
  | "add_records"
  | "update_records";

const CANONICAL_TOOL_NAMES: Record<ToolKey, string> = {
  list_tables: "smartsheet.list_tables",
  add_table: "smartsheet.add_table",
  list_fields: "smartsheet.list_fields",
  list_records: "smartsheet.list_records",
  add_records: "smartsheet.add_records",
  update_records: "smartsheet.update_records",
};

export interface TencentClientOptions {
  token: string;
  endpoint?: string;
  transport?: McpTransport;
  timeouts?: {
    discover?: number;
    initialize?: number;
    list?: number;
    call?: number;
  };
}

export interface TencentConnectionInfo {
  era: string;
  version: string | null;
  serverInfo: unknown;
  tools: string[];
}

export interface TencentTableInfo {
  sheetId: string;
  title: string;
  visible: boolean;
}

export type TencentTableRole = "trades" | "openings" | "meta";

export interface TencentEnsureTablesResult {
  tables: Record<TencentTableRole, TencentTableInfo>;
  created: string[];
  fields: Record<TencentTableRole, TableValidationResult>;
}

export interface TencentSheetRecords {
  fields: RemoteField[];
  records: TencentRemoteRecord[];
}

export interface TencentRecordUpdate {
  recordId: string;
  fieldValues: MirrorFieldValues;
}

export interface TencentProbeResult {
  written: {
    price: number;
    min_commission: number;
    commission_ppm: number;
  };
  readBack: {
    price: number | null;
    min_commission: number | null;
    commission_ppm: number | null;
  };
  recordId?: string;
  cleanup: "soft-deleted" | "kept";
  cleanupNote?: string;
}

const TABLE_ROLES: Array<{ role: TencentTableRole; spec: TencentTableSpec }> = [
  { role: "trades", spec: TENCENT_TABLES.trades },
  { role: "openings", spec: TENCENT_TABLES.openings },
  { role: "meta", spec: TENCENT_TABLES.meta },
];

function nonEmptyString(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed === "" ? undefined : trimmed;
}

function isInfrastructureError(error: TencentMcpError): boolean {
  return (
    error.kind === "desktop" ||
    error.kind === "bridge" ||
    error.kind === "config" ||
    error.kind === "auth" ||
    error.kind === "vip" ||
    error.kind === "timeout" ||
    error.kind === "sse" ||
    error.kind === "tools-missing" ||
    error.kind === "protocol" ||
    error.kind === "network"
  );
}

function errorFromToolText(text: string, token: string): TencentMcpError {
  return classifyTencentError(
    new McpError(text, { kind: "tool", body: text }),
    token,
  );
}

export class TencentDocsClient {
  private readonly token: string;
  private readonly endpoint: string;
  private readonly transport: McpTransport;
  private readonly timeouts: TencentClientOptions["timeouts"];
  private tools: McpTool[] = [];
  private connectPromise: Promise<McpSession> | null = null;

  constructor(options: TencentClientOptions) {
    this.token = options.token.trim();
    this.endpoint = options.endpoint ?? TENCENT_MCP_ENDPOINT;
    this.transport = options.transport ?? createDefaultMcpTransport();
    this.timeouts = options.timeouts;
  }

  async testConnection(): Promise<TencentConnectionInfo> {
    this.requireToken();
    const session = await this.connect();
    const tools = this.smartsheetToolNames();
    if (tools.length === 0) {
      throw tencentError("tools-missing", "未发现智能表格相关工具（请确认 token 权限）");
    }
    return {
      era: session.era,
      version: session.version,
      serverInfo: session.serverInfo,
      tools,
    };
  }

  async listTables(fileId: string): Promise<TencentTableInfo[]> {
    const id = this.requireFileId(fileId);
    const payload = await this.callToolJson("list_tables", { file_id: id });
    const rawList = payload.sheets ?? payload.tables;
    if (!Array.isArray(rawList)) {
      throw tencentError("invalid-response", "list_tables 缺少 sheets 数组");
    }
    const tables: TencentTableInfo[] = [];
    for (const item of rawList) {
      const record = asRecord(item);
      if (!record) continue;
      const sheetId = nonEmptyString(record.sheet_id ?? record.sheetId ?? record.id);
      const title = nonEmptyString(record.title ?? record.name);
      if (!sheetId || !title) continue;
      const visible = record.is_visible ?? record.isVisible;
      tables.push({
        sheetId,
        title,
        visible: visible !== false,
      });
    }
    return tables;
  }

  async addTable(fileId: string, name: string): Promise<TencentTableInfo> {
    const id = this.requireFileId(fileId);
    const tableName = nonEmptyString(name);
    if (!tableName) throw tencentError("config", "表名不能为空");
    const payload = await this.callToolJson("add_table", {
      file_id: id,
      properties: { sheet_id: tableName, title: tableName },
    });
    const properties = asRecord(payload.properties) ?? payload;
    const sheetId = nonEmptyString(
      properties.sheet_id ?? properties.sheetId ?? payload.sheet_id,
    );
    if (!sheetId) {
      throw tencentError("invalid-response", "add_table 未返回 sheet_id");
    }
    return { sheetId, title: tableName, visible: true };
  }

  async listFields(fileId: string, sheetId: string): Promise<RemoteField[]> {
    const id = this.requireFileId(fileId);
    const sheet = this.requireSheetId(sheetId, "表");
    const fields: RemoteField[] = [];
    let offset = 0;
    for (let page = 0; page < MAX_PAGES; page += 1) {
      const payload = await this.callToolJson("list_fields", {
        file_id: id,
        sheet_id: sheet,
        offset,
        limit: LIST_FIELDS_PAGE_SIZE,
      });
      const raw = payload.fields;
      if (!Array.isArray(raw)) {
        throw tencentError("invalid-response", "list_fields 缺少 fields 数组");
      }
      for (const item of raw) {
        const field = normalizeRemoteField(item);
        if (field) fields.push(field);
      }
      const hasMore = payload.has_more === true || payload.hasMore === true;
      if (!hasMore || raw.length === 0) break;
      const next = numericValue(payload.next);
      const nextOffset = next !== null && next > offset ? next : offset + raw.length;
      if (nextOffset <= offset) break;
      offset = nextOffset;
    }
    return fields;
  }

  async listAllRecords(
    fileId: string,
    sheetId: string,
  ): Promise<TencentSheetRecords> {
    const id = this.requireFileId(fileId);
    const sheet = this.requireSheetId(sheetId, "表");
    const fields = await this.listFields(id, sheet);
    const titleById = fieldTitleMap(fields);
    const records: TencentRemoteRecord[] = [];
    let offset = 0;
    let completed = false;
    for (let page = 0; page < MAX_RECORD_PAGES; page += 1) {
      const payload = await this.callToolJson("list_records", {
        file_id: id,
        sheet_id: sheet,
        offset,
        limit: LIST_RECORDS_PAGE_SIZE,
      });
      const rawRecords = payload.records;
      if (!Array.isArray(rawRecords)) {
        throw tencentError("invalid-response", "list_records 缺少 records 数组");
      }
      for (const raw of rawRecords) {
        const record = this.parseRecord(raw, titleById);
        if (!record?.recordId) {
          throw tencentError("invalid-response", "list_records 记录缺少 record_id");
        }
        records.push({ recordId: record.recordId, values: record.values });
      }
      if (rawRecords.length === 0) {
        completed = true;
        break;
      }
      const hasMore = payload.has_more === true || payload.hasMore === true;
      const next = numericValue(payload.next);
      const nextFromServer =
        next !== null && next > offset ? next : null;
      const fullPage = rawRecords.length >= LIST_RECORDS_PAGE_SIZE;
      if (!hasMore && nextFromServer === null && !fullPage) {
        completed = true;
        break;
      }
      const nextOffset = nextFromServer ?? offset + rawRecords.length;
      if (nextOffset <= offset) {
        throw tencentError("invalid-response", "list_records 分页游标未前进");
      }
      offset = nextOffset;
    }
    if (!completed) {
      throw tencentError(
        "invalid-response",
        `list_records 分页超过 ${MAX_RECORD_PAGES} 页上限`,
      );
    }
    return { fields, records };
  }

  async addRecords(
    fileId: string,
    sheetId: string,
    records: MirrorFieldValues[],
  ): Promise<string[]> {
    const id = this.requireFileId(fileId);
    const sheet = this.requireSheetId(sheetId, "表");
    const recordIds: string[] = [];
    for (let start = 0; start < records.length; start += RECORD_BATCH_SIZE) {
      const chunk = records.slice(start, start + RECORD_BATCH_SIZE);
      const payload = await this.callToolJson("add_records", {
        file_id: id,
        sheet_id: sheet,
        records: chunk.map((fieldValues) => ({ field_values: fieldValues })),
      });
      const returned = payload.records;
      if (!Array.isArray(returned) || returned.length !== chunk.length) {
        throw tencentError(
          "invalid-response",
          "add_records 返回记录数量不一致",
        );
      }
      for (const raw of returned) {
        const record = asRecord(raw);
        const recordId = nonEmptyString(
          record?.record_id ?? record?.recordId,
        );
        if (!recordId) {
          throw tencentError("invalid-response", "add_records 未返回 record_id");
        }
        recordIds.push(recordId);
      }
    }
    return recordIds;
  }

  async updateRecords(
    fileId: string,
    sheetId: string,
    updates: TencentRecordUpdate[],
  ): Promise<void> {
    const id = this.requireFileId(fileId);
    const sheet = this.requireSheetId(sheetId, "表");
    for (let start = 0; start < updates.length; start += RECORD_BATCH_SIZE) {
      const chunk = updates.slice(start, start + RECORD_BATCH_SIZE);
      await this.callToolJson("update_records", {
        file_id: id,
        sheet_id: sheet,
        records: chunk.map((update) => ({
          record_id: update.recordId,
          field_values: update.fieldValues,
        })),
      });
    }
  }

  async upsertMetaRows(
    fileId: string,
    sheetId: string,
    rows: Record<string, string>,
  ): Promise<void> {
    const id = this.requireFileId(fileId);
    const sheet = this.requireSheetId(sheetId, "stock_meta 表");
    const { records } = await this.listAllRecords(id, sheet);
    const idsByKey = new Map<string, string[]>();
    for (const record of records) {
      const key = record.values.key;
      if (typeof key !== "string" || key === "") continue;
      const ids = idsByKey.get(key) ?? [];
      ids.push(record.recordId);
      idsByKey.set(key, ids);
    }
    const updates: TencentRecordUpdate[] = [];
    const creates: MirrorFieldValues[] = [];
    for (const [key, value] of Object.entries(rows)) {
      const fieldValues = [
        buildFieldValueEntry("key", "text", key),
        buildFieldValueEntry("value", "text", value),
      ];
      const existing = idsByKey.get(key) ?? [];
      if (existing.length > 0) {
        for (const recordId of existing) {
          updates.push({ recordId, fieldValues });
        }
      } else {
        creates.push(fieldValues);
      }
    }
    if (updates.length > 0) await this.updateRecords(id, sheet, updates);
    if (creates.length > 0) await this.addRecords(id, sheet, creates);
  }

  async validateFields(
    fileId: string,
    sheetId: string,
    spec: TencentTableSpec,
  ): Promise<TableValidationResult> {
    const fields = await this.listFields(fileId, sheetId);
    return validateTableFields(spec, fields);
  }

  async ensureTables(fileId: string): Promise<TencentEnsureTablesResult> {
    const id = this.requireFileId(fileId);
    const existing = await this.listTables(id);
    const tables = {} as Record<TencentTableRole, TencentTableInfo>;
    const created: string[] = [];
    for (const { role, spec } of TABLE_ROLES) {
      const found = existing.find((table) => table.title === spec.name);
      if (found) {
        tables[role] = found;
      } else {
        tables[role] = await this.addTable(id, spec.name);
        created.push(spec.name);
      }
    }

    const fields = {} as Record<TencentTableRole, TableValidationResult>;
    for (const { role, spec } of TABLE_ROLES) {
      const remote = await this.listFields(id, tables[role].sheetId);
      fields[role] = validateTableFields(spec, remote);
    }
    return { tables, created, fields };
  }

  async probe(
    fileId: string,
    tradesSheetId: string,
    now: number = Date.now(),
  ): Promise<TencentProbeResult> {
    const id = this.requireFileId(fileId);
    const sheet = this.requireSheetId(tradesSheetId, "stock_trades 表");
    const remoteFields = await this.listFields(id, sheet);
    const validation = validateTableFields(TENCENT_TABLES.trades, remoteFields);
    if (!validation.ok) {
      throw tencentError("schema", validation.issues.join("；"));
    }
    const entries = buildProbeFieldValues(now);
    const addPayload = await this.callToolJson("add_records", {
      file_id: id,
      sheet_id: sheet,
      records: [{ field_values: entries }],
    });
    const recordId = firstRecordId(addPayload);

    let failure: TencentMcpError | null = null;
    let readBackRecord: { recordId?: string; values: Record<string, unknown> } | null = null;
    try {
      readBackRecord = await this.findProbeRecord(
        id,
        sheet,
        recordId,
        fieldTitleMap(remoteFields),
      );
      if (!readBackRecord) {
        failure = tencentError("probe-mismatch", "未找到写入的探针行");
      } else {
        const match = probeMatches(readBackRecord.values);
        if (!match.ok) {
          failure = tencentError("probe-mismatch", match.mismatches.join("；"));
        }
      }
    } catch (error) {
      const mapped = classifyTencentError(error, this.token);
      failure = mapped;
    }

    const targetRecordId = readBackRecord?.recordId ?? recordId;
    const cleanupResult = await this.cleanupProbe(id, sheet, targetRecordId);
    if (failure) throw failure;

    const values = readBackRecord?.values ?? {};
    return {
      written: {
        price: PROBE_EXPECTED.price,
        min_commission: PROBE_EXPECTED.min_commission,
        commission_ppm: PROBE_EXPECTED.commission_ppm,
      },
      readBack: {
        price: numericValue(values.price),
        min_commission: numericValue(values.min_commission),
        commission_ppm: numericValue(values.commission_ppm),
      },
      ...(targetRecordId ? { recordId: targetRecordId } : {}),
      cleanup: cleanupResult.cleanup,
      ...(cleanupResult.note ? { cleanupNote: cleanupResult.note } : {}),
    };
  }

  private async findProbeRecord(
    fileId: string,
    sheetId: string,
    recordId: string | undefined,
    titleById: Map<string, string>,
  ): Promise<{ recordId?: string; values: Record<string, unknown> } | null> {
    if (recordId) {
      const payload = await this.callToolJson("list_records", {
        file_id: fileId,
        sheet_id: sheetId,
        record_ids: [recordId],
        limit: LIST_RECORDS_PAGE_SIZE,
      });
      const rawRecords = Array.isArray(payload.records) ? payload.records : [];
      for (const raw of rawRecords) {
        const record = this.parseRecord(raw, titleById);
        if (record && (record.recordId === recordId || record.values.trade_id === PROBE_TRADE_ID)) {
          return record;
        }
      }
    }
    let offset = 0;
    for (let page = 0; page < MAX_PAGES; page += 1) {
      const payload = await this.callToolJson("list_records", {
        file_id: fileId,
        sheet_id: sheetId,
        offset,
        limit: LIST_RECORDS_PAGE_SIZE,
      });
      const rawRecords = payload.records;
      if (!Array.isArray(rawRecords)) {
        throw tencentError("invalid-response", "list_records 缺少 records 数组");
      }
      for (const raw of rawRecords) {
        const record = this.parseRecord(raw, titleById);
        if (!record) continue;
        if (record.recordId === recordId || record.values.trade_id === PROBE_TRADE_ID) {
          return record;
        }
      }
      const hasMore = payload.has_more === true || payload.hasMore === true;
      if (!hasMore || rawRecords.length === 0) break;
      const next = numericValue(payload.next);
      const nextOffset =
        next !== null && next > offset ? next : offset + rawRecords.length;
      if (nextOffset <= offset) break;
      offset = nextOffset;
    }
    return null;
  }

  private parseRecord(
    raw: unknown,
    titleById: Map<string, string>,
  ): { recordId?: string; values: Record<string, unknown> } | null {
    const record = asRecord(raw);
    if (!record) return null;
    const recordId = nonEmptyString(record.record_id ?? record.recordId);
    const rawValues = record.field_values ?? record.fieldValues ?? {};
    const values = parseFieldValues(rawValues, titleById);
    return {
      ...(recordId ? { recordId } : {}),
      values,
    };
  }

  private async cleanupProbe(
    fileId: string,
    sheetId: string,
    recordId: string | undefined,
  ): Promise<{
    cleanup: TencentProbeResult["cleanup"];
    note?: string;
  }> {
    if (!recordId) {
      return { cleanup: "kept", note: "未获得探针记录 ID，探针行未清理" };
    }
    if (!this.findOptionalTool("update_records")) {
      return { cleanup: "kept", note: "缺少 update_records 工具，探针行未标记删除" };
    }
    try {
      await this.callToolJson("update_records", {
        file_id: fileId,
        sheet_id: sheetId,
        records: [
          {
            record_id: recordId,
            field_values: [{ field: "deleted", bool_value: true }],
          },
        ],
      });
      return { cleanup: "soft-deleted" };
    } catch (error) {
      const mapped = classifyTencentError(error, this.token);
      if (isInfrastructureError(mapped)) throw mapped;
      return { cleanup: "kept", note: mapped.message };
    }
  }

  private async connect(): Promise<McpSession> {
    if (!this.connectPromise) {
      const run = this.doConnect().catch((error: unknown) => {
        if (this.connectPromise === run) this.connectPromise = null;
        throw classifyTencentError(error, this.token);
      });
      this.connectPromise = run;
    }
    return this.connectPromise;
  }

  private async doConnect(): Promise<McpSession> {
    const session = new McpSession({
      endpoint: this.endpoint,
      transport: this.transport,
      authHeaders: { Authorization: this.token },
      clientInfo: DEFAULT_CLIENT_INFO,
      timeouts: this.timeouts,
    });
    await session.connect();
    await session.listTools();
    this.tools = session.tools;
    return session;
  }

  private requireToken(): void {
    if (!this.token) throw tencentError("config", "请先填写腾讯文档 MCP token");
  }

  private requireFileId(fileId: string): string {
    this.requireToken();
    const id = fileId.trim();
    if (!id) throw tencentError("config", "请先填写腾讯文档文件 ID（fileId）");
    return id;
  }

  private requireSheetId(sheetId: string, label: string): string {
    const id = sheetId.trim();
    if (!id) throw tencentError("config", `请先填写${label} ID（sheetId）`);
    return id;
  }

  private smartsheetToolNames(): string[] {
    return this.tools
      .map((tool) => tool.name)
      .filter((name) => {
        if (name.toLowerCase().includes("smartsheet")) return true;
        const short = name.includes(".") ? name.slice(name.lastIndexOf(".") + 1) : name;
        return short in CANONICAL_TOOL_NAMES;
      })
      .sort();
  }

  private findOptionalTool(key: ToolKey): string | null {
    const canonical = CANONICAL_TOOL_NAMES[key];
    const byName = this.tools.find((tool) => {
      const name = tool.name;
      return name === canonical || name === key || name.endsWith(`.${key}`);
    });
    return byName?.name ?? null;
  }

  private requireTool(key: ToolKey): string {
    const name = this.findOptionalTool(key);
    if (!name) throw tencentError("tools-missing", CANONICAL_TOOL_NAMES[key]);
    return name;
  }

  private async callToolJson(
    key: ToolKey,
    args: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    this.requireToken();
    const session = await this.connect();
    const toolName = this.requireTool(key);
    try {
      const result = await session.callTool(toolName, args);
      return this.extractPayload(result);
    } catch (error) {
      throw classifyTencentError(error, this.token);
    }
  }

  private extractPayload(result: unknown): Record<string, unknown> {
    const record = asRecord(result);
    if (!record) {
      throw tencentError("invalid-response", "工具返回不是对象");
    }
    if (record.isError === true) {
      const text = contentText(record.content) || "工具返回错误";
      throw errorFromToolText(text, this.token);
    }
    let payload: Record<string, unknown> | undefined;
    const structured = asRecord(record.structuredContent);
    if (structured) {
      payload = structured;
    } else if (Array.isArray(record.content)) {
      const text = contentText(record.content);
      if (text === "") {
        throw tencentError("invalid-response", "工具返回内容为空");
      }
      let parsed: unknown;
      try {
        parsed = JSON.parse(text);
      } catch {
        throw tencentError("invalid-response", "工具返回不是合法 JSON");
      }
      payload = asRecord(parsed);
      if (!payload) {
        throw tencentError("invalid-response", "工具返回不是 JSON 对象");
      }
    } else {
      payload = record;
    }
    const errorValue = payload.error;
    if (
      (typeof errorValue === "string" && errorValue.trim() !== "") ||
      (errorValue !== undefined &&
        errorValue !== null &&
        typeof errorValue === "object" &&
        Object.keys(errorValue as object).length > 0)
    ) {
      const text =
        typeof errorValue === "string" ? errorValue : JSON.stringify(errorValue);
      throw errorFromToolText(text, this.token);
    }
    return payload;
  }
}

function contentText(content: unknown): string {
  if (!Array.isArray(content)) return "";
  const parts: string[] = [];
  for (const item of content) {
    const record = asRecord(item);
    if (record && typeof record.text === "string") parts.push(record.text);
  }
  return parts.join("\n").trim();
}

function firstRecordId(payload: Record<string, unknown>): string | undefined {
  const records = payload.records;
  if (Array.isArray(records)) {
    const first = asRecord(records[0]);
    const id = nonEmptyString(first?.record_id ?? first?.recordId);
    if (id) return id;
  }
  return nonEmptyString(payload.record_id ?? payload.recordId);
}

function fieldTitleMap(fields: RemoteField[]): Map<string, string> {
  const map = new Map<string, string>();
  for (const field of fields) {
    if (field.id) map.set(field.id, field.title);
  }
  return map;
}

export function createDefaultTencentClient(token: string): TencentDocsClient {
  return new TencentDocsClient({ token });
}

export type { TencentTableSpec };
