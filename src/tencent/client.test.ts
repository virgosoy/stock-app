import { describe, expect, it } from "vitest";
import type { McpTool, McpTransportRequest, McpTransportResponse } from "./mcp-client.mjs";
import {
  TencentDocsClient,
  type TencentClientOptions,
} from "./client";
import { TencentMcpError } from "./errors";
import { TENCENT_TABLES, PROBE_TRADE_ID, type TencentTableSpec } from "./schema";

const TOKEN = "td-token-secret-abcdef";

function standardTools(): McpTool[] {
  return [
    "smartsheet.list_tables",
    "smartsheet.add_table",
    "smartsheet.list_fields",
    "smartsheet.add_fields",
    "smartsheet.list_records",
    "smartsheet.add_records",
    "smartsheet.update_records",
    "smartsheet.delete_records",
  ].map((name) => ({ name }));
}

interface ToolCall {
  name: string;
  args: Record<string, unknown>;
  headers: Record<string, string>;
}

type ToolResult =
  | Record<string, unknown>
  | { rpcError: { code: number; message: string } }
  | { mcpError: string };

class FakeMcpServer {
  tools: McpTool[] = standardTools();
  handlers = new Map<string, (args: Record<string, unknown>) => ToolResult>();
  calls: ToolCall[] = [];
  requests: Array<{ method: string; headers: Record<string, string>; body: Record<string, unknown> }> = [];
  httpOverride: ((body: Record<string, unknown>) => McpTransportResponse | null) | null = null;

  on(name: string, handler: (args: Record<string, unknown>) => ToolResult): void {
    this.handlers.set(name, handler);
  }

  transport = async (request: McpTransportRequest): Promise<McpTransportResponse> => {
    const body = JSON.parse(request.body) as Record<string, unknown>;
    this.requests.push({ method: String(body.method), headers: request.headers, body });
    const override = this.httpOverride?.(body);
    if (override) return override;
    if (body.method === "server/discover") {
      return { status: 404, headers: {}, body: "" };
    }
    if (body.method === "initialize") {
      return {
        status: 200,
        headers: {
          "content-type": "application/json",
          "mcp-session-id": "session-1",
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: body.id,
          result: {
            protocolVersion: "2025-11-25",
            capabilities: { tools: {} },
            serverInfo: { name: "tencent-docs-fake", version: "1.0.0" },
          },
        }),
      };
    }
    if (body.method === "notifications/initialized") {
      return { status: 202, headers: {}, body: "" };
    }
    if (body.method === "tools/list") {
      return {
        status: 200,
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: body.id,
          result: { tools: this.tools },
        }),
      };
    }
    if (body.method === "tools/call") {
      const params = body.params as { name: string; arguments?: Record<string, unknown> };
      this.calls.push({
        name: params.name,
        args: params.arguments ?? {},
        headers: request.headers,
      });
      const handler = this.handlers.get(params.name);
      const payload = handler
        ? handler(params.arguments ?? {})
        : ({ error: `未注册工具 ${params.name}` } as Record<string, unknown>);
      if ("rpcError" in payload) {
        return {
          status: 200,
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: body.id,
            error: (payload as { rpcError: unknown }).rpcError,
          }),
        };
      }
      if ("mcpError" in payload) {
        return {
          status: 200,
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: body.id,
            result: {
              isError: true,
              content: [{ type: "text", text: String((payload as { mcpError: unknown }).mcpError) }],
            },
          }),
        };
      }
      return {
        status: 200,
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: body.id,
          result: {
            content: [{ type: "text", text: JSON.stringify(payload) }],
          },
        }),
      };
    }
    return {
      status: 200,
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: body.id,
        error: { code: -32601, message: "unknown method" },
      }),
    };
  };
}

function remoteFieldPayload(spec: TencentTableSpec, overrides: Record<string, Record<string, unknown>> = {}) {
  return spec.fields.map((field, index) => {
    const base: Record<string, unknown> = {
      field_id: `f${index}`,
      field_title: field.title,
      field_type: field.type,
    };
    if (field.type === "currency") {
      base.property_currency = {
        currency_type: field.currencyType ?? 1,
        decimal_places: field.decimals ?? 2,
      };
    }
    return { ...base, ...(overrides[field.title] ?? {}) };
  });
}

function makeClient(
  server: FakeMcpServer,
  extra: Partial<TencentClientOptions> = {},
): TencentDocsClient {
  return new TencentDocsClient({
    token: TOKEN,
    transport: server.transport,
    ...extra,
  });
}

function expectTencentError(error: unknown): TencentMcpError {
  expect(error).toBeInstanceOf(TencentMcpError);
  return error as TencentMcpError;
}

describe("TencentDocsClient connection", () => {
  it("connects over legacy MCP with Authorization token and lists smartsheet tools", async () => {
    const server = new FakeMcpServer();
    server.tools.push({ name: "drive.list_files" });
    const client = makeClient(server);
    const result = await client.testConnection();
    expect(result.era).toBe("legacy");
    expect(result.tools).toEqual(
      standardTools()
        .map((tool) => tool.name)
        .sort(),
    );
    expect(result.tools).not.toContain("drive.list_files");
    const initialize = server.requests.find((request) => request.method === "initialize");
    expect(initialize?.headers.Authorization).toBe(TOKEN);
  });

  it("maps HTTP 401 to auth error and redacts the token", async () => {
    const server = new FakeMcpServer();
    server.httpOverride = (body) =>
      body.method === "initialize"
        ? {
            status: 401,
            headers: {},
            body: JSON.stringify({ error: "invalid_token", token: TOKEN }),
          }
        : null;
    const client = makeClient(server);
    try {
      await client.testConnection();
      throw new Error("expected rejection");
    } catch (error) {
      const mapped = expectTencentError(error);
      expect(mapped.kind).toBe("auth");
      expect(mapped.message).not.toContain(TOKEN);
    }
  });

  it("maps JSON-RPC 400007 to vip error", async () => {
    const server = new FakeMcpServer();
    server.on("smartsheet.list_tables", () => ({
      rpcError: { code: 400007, message: "需要超级会员" },
    }));
    const client = makeClient(server);
    await expect(client.listTables("file-1")).rejects.toMatchObject({
      kind: "vip",
    });
  });

  it("reports missing tools distinctly", async () => {
    const server = new FakeMcpServer();
    server.tools = standardTools().filter((tool) => tool.name !== "smartsheet.add_table");
    const client = makeClient(server);
    try {
      await client.addTable("file-1", "stock_trades");
      throw new Error("expected rejection");
    } catch (error) {
      const mapped = expectTencentError(error);
      expect(mapped.kind).toBe("tools-missing");
      expect(mapped.message).toContain("add_table");
    }
  });

  it("rejects missing config with a config error", async () => {
    const server = new FakeMcpServer();
    const client = new TencentDocsClient({ token: "", transport: server.transport });
    await expect(client.testConnection()).rejects.toMatchObject({ kind: "config" });
    const client2 = makeClient(server);
    await expect(client2.listTables("  ")).rejects.toMatchObject({ kind: "config" });
  });
});

describe("TencentDocsClient tables and fields", () => {
  it("discovers existing tables and normalizes ids", async () => {
    const server = new FakeMcpServer();
    server.on("smartsheet.list_tables", () => ({
      sheets: [
        { sheet_id: "s1", title: "stock_trades", is_visible: true },
        { sheet_id: "s2", title: "其他", is_visible: false },
      ],
      error: "",
    }));
    const client = makeClient(server);
    const tables = await client.listTables("file-1");
    expect(tables).toEqual([
      { sheetId: "s1", title: "stock_trades", visible: true },
      { sheetId: "s2", title: "其他", visible: false },
    ]);
    expect(server.calls[0].args).toEqual({ file_id: "file-1" });
  });

  it("discovers existing tables and validates their fields", async () => {
    const server = new FakeMcpServer();
    server.on("smartsheet.list_tables", () => ({
      sheets: [
        { sheet_id: "t-trades", title: "stock_trades", is_visible: true },
        { sheet_id: "t-openings", title: "stock_openings", is_visible: true },
        { sheet_id: "t-meta", title: "stock_meta", is_visible: true },
      ],
      error: "",
    }));
    server.on("smartsheet.list_fields", (args) => {
      const spec =
        args.sheet_id === "t-trades"
          ? TENCENT_TABLES.trades
          : args.sheet_id === "t-openings"
            ? TENCENT_TABLES.openings
            : TENCENT_TABLES.meta;
      return { fields: remoteFieldPayload(spec), error: "" };
    });

    const client = makeClient(server);
    const result = await client.ensureTables("file-1");
    expect(result.created).toEqual([]);
    expect(result.tables.trades.sheetId).toBe("t-trades");
    expect(result.tables.openings.sheetId).toBe("t-openings");
    expect(result.tables.meta.sheetId).toBe("t-meta");
    expect(result.fields).toEqual({
      trades: { ok: true, issues: [] },
      openings: { ok: true, issues: [] },
      meta: { ok: true, issues: [] },
    });
    expect(server.calls.some((call) => call.name === "smartsheet.add_table")).toBe(false);
    expect(server.calls.some((call) => call.name === "smartsheet.add_fields")).toBe(false);
  });

  it("creates missing tables and reports missing columns for manual setup", async () => {
    const server = new FakeMcpServer();
    const tables = new Map<string, string>([["stock_trades", "t-trades"]]);
    let nextId = 1;
    server.on("smartsheet.list_tables", () => ({
      sheets: [...tables.entries()].map(([title, id]) => ({
        sheet_id: id,
        title,
        is_visible: true,
      })),
      error: "",
    }));
    server.on("smartsheet.add_table", (args) => {
      const properties = args.properties as { sheet_id: string; title: string };
      const id = `t-${nextId++}`;
      tables.set(properties.sheet_id, id);
      return { properties: { sheet_id: id, title: properties.title, index: 0 }, error: "" };
    });
    server.on("smartsheet.list_fields", (args) => ({
      fields:
        args.sheet_id === "t-trades"
          ? remoteFieldPayload(TENCENT_TABLES.trades)
          : [],
      error: "",
    }));

    const client = makeClient(server);
    const result = await client.ensureTables("file-1");
    expect(result.created).toEqual(["stock_openings", "stock_meta"]);
    expect(result.tables.openings.title).toBe("stock_openings");
    expect(result.fields.trades).toEqual({ ok: true, issues: [] });
    expect(result.fields.openings.ok).toBe(false);
    expect(result.fields.openings.issues.join("；")).toContain("opening_id");
    expect(result.fields.meta.ok).toBe(false);
    expect(result.fields.meta.issues.join("；")).toContain("key");
    // 建列是开发期/手工步骤，不在运行时自动调用 add_fields。
    expect(server.calls.some((call) => call.name === "smartsheet.add_fields")).toBe(false);
  });

  it("reports missing columns for an existing table without calling add_fields", async () => {
    const server = new FakeMcpServer();
    server.on("smartsheet.list_tables", () => ({
      sheets: [
        { sheet_id: "t-trades", title: "stock_trades", is_visible: true },
        { sheet_id: "t-openings", title: "stock_openings", is_visible: true },
        { sheet_id: "t-meta", title: "stock_meta", is_visible: true },
      ],
      error: "",
    }));
    server.on("smartsheet.list_fields", (args) => {
      if (args.sheet_id === "t-trades") return { fields: remoteFieldPayload(TENCENT_TABLES.trades), error: "" };
      if (args.sheet_id === "t-openings") return { fields: [], error: "" };
      return { fields: remoteFieldPayload(TENCENT_TABLES.meta), error: "" };
    });
    const client = makeClient(server);
    const result = await client.ensureTables("file-1");
    expect(result.created).toEqual([]);
    expect(result.fields.openings.ok).toBe(false);
    expect(result.fields.openings.issues).toContain("缺少列 opening_id");
    expect(server.calls.some((call) => call.name === "smartsheet.add_fields")).toBe(false);
  });

  it("pages through list_fields using has_more and next", async () => {
    const server = new FakeMcpServer();
    const all = remoteFieldPayload(TENCENT_TABLES.meta);
    server.on("smartsheet.list_fields", (args) => {
      const offset = Number(args.offset ?? 0);
      const page = all.slice(offset, offset + 1);
      return {
        fields: page,
        has_more: offset + 1 < all.length,
        next: offset + 1,
        error: "",
      };
    });
    const client = makeClient(server);
    const fields = await client.listFields("file-1", "t-meta");
    expect(fields.map((field) => field.title)).toEqual(["key", "value"]);
    expect(server.calls).toHaveLength(2);
  });
});

describe("TencentDocsClient records", () => {
  it("pages through list_records, paginates with next, and resolves field ids to titles", async () => {
    const server = new FakeMcpServer();
    server.on("smartsheet.list_fields", () => ({
      fields: [
        { field_id: "fid-id", field_title: "trade_id", field_type: "text" },
        { field_id: "fid-price", field_title: "price", field_type: "currency" },
        { field_id: "fid-deleted", field_title: "deleted", field_type: "checkbox" },
      ],
      error: "",
    }));
    server.on("smartsheet.list_records", (args) => {
      const offset = Number(args.offset ?? 0);
      if (offset === 0) {
        return {
          records: [
            {
              record_id: "rec-1",
              field_values: [
                { field: "fid-id", text_value: { items: [{ text: "t1", type: "text" }] } },
                { field: "fid-price", number_value: 4.067 },
                { field: "fid-deleted", bool_value: true },
              ],
            },
          ],
          has_more: true,
          next: 100,
          error: "",
        };
      }
      return {
        records: [
          {
            record_id: "rec-2",
            field_values: [
              { field: "fid-id", text_value: { items: [{ text: "t2", type: "text" }] } },
            ],
          },
        ],
        has_more: false,
        error: "",
      };
    });

    const client = makeClient(server);
    const result = await client.listAllRecords("file-1", "t-trades");
    expect(result.records).toEqual([
      {
        recordId: "rec-1",
        values: { trade_id: "t1", price: 4.067, deleted: true },
      },
      { recordId: "rec-2", values: { trade_id: "t2" } },
    ]);
    expect(result.fields.map((field) => field.title)).toEqual([
      "trade_id",
      "price",
      "deleted",
    ]);
    const listCalls = server.calls.filter((call) => call.name === "smartsheet.list_records");
    expect(listCalls).toHaveLength(2);
    expect(listCalls[0].args).toEqual({
      file_id: "file-1",
      sheet_id: "t-trades",
      offset: 0,
      limit: 100,
    });
    expect(listCalls[1].args).toMatchObject({ offset: 100, limit: 100 });
  });

  it("adds records in batches and returns remote record ids in order", async () => {
    const server = new FakeMcpServer();
    let counter = 0;
    const batches: unknown[] = [];
    server.on("smartsheet.add_records", (args) => {
      const records = args.records as Array<{ field_values: unknown }>;
      batches.push(records);
      return {
        records: records.map(() => ({ record_id: `new-${++counter}` })),
        error: "",
      };
    });
    const client = makeClient(server);
    const ids = await client.addRecords("file-1", "t-trades", [
      [{ field: "trade_id", text_value: { items: [{ text: "a", type: "text" }] } }],
      [{ field: "trade_id", text_value: { items: [{ text: "b", type: "text" }] } }],
    ]);
    expect(ids).toEqual(["new-1", "new-2"]);
    expect(batches[0]).toHaveLength(2);
    expect(server.calls[0]).toMatchObject({
      name: "smartsheet.add_records",
      args: { file_id: "file-1", sheet_id: "t-trades" },
    });
  });

  it("updates records by record id, including soft delete", async () => {
    const server = new FakeMcpServer();
    server.on("smartsheet.update_records", () => ({ error: "" }));
    const client = makeClient(server);
    await client.updateRecords("file-1", "t-trades", [
      {
        recordId: "rec-1",
        fieldValues: [{ field: "deleted", bool_value: true }],
      },
    ]);
    expect(server.calls[0]).toMatchObject({
      name: "smartsheet.update_records",
      args: {
        file_id: "file-1",
        sheet_id: "t-trades",
        records: [
          {
            record_id: "rec-1",
            field_values: [{ field: "deleted", bool_value: true }],
          },
        ],
      },
    });
  });

  it("upserts meta rows by key: updates existing and adds missing", async () => {
    const server = new FakeMcpServer();
    server.on("smartsheet.list_fields", () => ({
      fields: [
        { field_id: "f-key", field_title: "key", field_type: "text" },
        { field_id: "f-value", field_title: "value", field_type: "text" },
      ],
      error: "",
    }));
    server.on("smartsheet.list_records", () => ({
      records: [
        {
          record_id: "meta-1",
          field_values: [
            { field: "f-key", text_value: { items: [{ text: "schema_version", type: "text" }] } },
            { field: "f-value", text_value: { items: [{ text: "0", type: "text" }] } },
          ],
        },
      ],
      has_more: false,
      error: "",
    }));
    let nextMeta = 1;
    server.on("smartsheet.update_records", () => ({ error: "" }));
    server.on("smartsheet.add_records", (args) => {
      const records = args.records as unknown[];
      return { records: records.map(() => ({ record_id: `meta-new-${nextMeta++}` })), error: "" };
    });
    const client = makeClient(server);
    await client.upsertMetaRows("file-1", "t-meta", {
      schema_version: "1",
      last_sync_at: "1760000000000",
    });
    const updateCall = server.calls.find((call) => call.name === "smartsheet.update_records");
    expect(updateCall?.args.records).toEqual([
      {
        record_id: "meta-1",
        field_values: [
          {
            field: "key",
            text_value: { items: [{ text: "schema_version", type: "text" }] },
          },
          {
            field: "value",
            text_value: { items: [{ text: "1", type: "text" }] },
          },
        ],
      },
    ]);
    const addCall = server.calls.find((call) => call.name === "smartsheet.add_records");
    expect(addCall?.args.records).toEqual([
      {
        field_values: [
          {
            field: "key",
            text_value: { items: [{ text: "last_sync_at", type: "text" }] },
          },
          {
            field: "value",
            text_value: { items: [{ text: "1760000000000", type: "text" }] },
          },
        ],
      },
    ]);
  });

  it("keeps paging when a full page omits has_more, and fails loudly past the page cap", async () => {
    const server = new FakeMcpServer();
    server.on("smartsheet.list_fields", () => ({
      fields: [{ field_id: "f1", field_title: "trade_id", field_type: "text" }],
      error: "",
    }));
    const fullPage = Array.from({ length: 100 }, (_, index) => ({
      record_id: `rec-${index}`,
      field_values: [
        { field: "f1", text_value: { items: [{ text: `t${index}`, type: "text" }] } },
      ],
    }));
    server.on("smartsheet.list_records", (args) => ({
      records: Number(args.offset ?? 0) === 0 ? fullPage : [],
      error: "",
    }));
    const client = makeClient(server);
    const result = await client.listAllRecords("file-1", "t-trades");
    expect(result.records).toHaveLength(100);
    const calls = server.calls.filter((call) => call.name === "smartsheet.list_records");
    expect(calls).toHaveLength(2);
    expect(calls[1].args).toMatchObject({ offset: 100, limit: 100 });
  });

  it("rejects remote records without a record_id", async () => {
    const server = new FakeMcpServer();
    server.on("smartsheet.list_fields", () => ({ fields: [], error: "" }));
    server.on("smartsheet.list_records", () => ({
      records: [{ record_id: "", field_values: [] }],
      has_more: false,
      error: "",
    }));
    const client = makeClient(server);
    await expect(client.listAllRecords("file-1", "t-trades")).rejects.toMatchObject({
      kind: "invalid-response",
    });
  });
});

describe("TencentDocsClient probe", () => {
  function setupProbeServer(options: {
    readBackOverride?: Record<string, unknown>;
    includeUpdateTool?: boolean;
    fieldsOverride?: Record<string, Record<string, unknown>>;
  } = {}) {
    const server = new FakeMcpServer();
    if (options.includeUpdateTool === false) {
      server.tools = server.tools.filter((tool) => tool.name !== "smartsheet.update_records");
    }
    let stored: Record<string, unknown> = {};
    let recordId = "";
    server.on("smartsheet.list_fields", () => ({
      fields: remoteFieldPayload(TENCENT_TABLES.trades, options.fieldsOverride),
      error: "",
    }));
    server.on("smartsheet.add_records", (args) => {
      const records = args.records as Array<{ field_values: Array<Record<string, unknown>> }>;
      const entry = records[0].field_values;
      stored = {};
      for (const item of entry) {
        const field = String(item.field);
        if ("number_value" in item) stored[field] = item.number_value;
        else if ("string_value" in item) stored[field] = item.string_value;
        else if ("bool_value" in item) stored[field] = item.bool_value;
        else if ("text_value" in item) {
          const items = (item.text_value as { items: Array<{ text: string }> }).items;
          stored[field] = items.map((part) => part.text).join("");
        }
      }
      recordId = "rec-1";
      return { records: [{ record_id: recordId, field_values: [] }], error: "" };
    });
    server.on("smartsheet.list_records", (args) => {
      const requested = (args.record_ids as string[] | undefined) ?? [];
      if (requested.length > 0 && !requested.includes(recordId)) {
        return { records: [], has_more: false, error: "" };
      }
      const values = { ...stored, ...(options.readBackOverride ?? {}) };
      const fieldValues = Object.entries(values).map(([field, value]) => {
        if (typeof value === "number") return { field, number_value: value };
        if (typeof value === "boolean") return { field, bool_value: value };
        if (field === "trade_id") {
          return { field, text_value: { items: [{ text: String(value), type: "text" }] } };
        }
        return { field, string_value: String(value) };
      });
      return {
        records: [{ record_id: recordId, field_values: fieldValues }],
        has_more: false,
        error: "",
      };
    });
    server.on("smartsheet.update_records", () => ({ error: "" }));
    return { server };
  }

  it("writes probe values, reads them back consistently, and soft-deletes the probe row", async () => {
    const { server } = setupProbeServer();
    const client = makeClient(server);
    const result = await client.probe("file-1", "t-trades", 1_760_000_000_000);
    expect(result.written).toEqual({ price: 4.067, min_commission: 5, commission_ppm: 250 });
    expect(result.readBack).toEqual({ price: 4.067, min_commission: 5, commission_ppm: 250 });
    expect(result.cleanup).toBe("soft-deleted");
    expect(result.recordId).toBe("rec-1");

    const addCall = server.calls.find((call) => call.name === "smartsheet.add_records");
    const records = addCall?.args.records as Array<{ field_values: Array<Record<string, unknown>> }>;
    const entries = records[0].field_values;
    const byField = new Map(entries.map((entry) => [String(entry.field), entry]));
    expect(byField.get("trade_id")).toEqual({
      field: "trade_id",
      text_value: { items: [{ text: PROBE_TRADE_ID, type: "text" }] },
    });
    expect(byField.get("price")).toEqual({ field: "price", number_value: 4.067 });
    expect(byField.get("min_commission")).toEqual({ field: "min_commission", number_value: 5 });
    expect(byField.get("commission_ppm")).toEqual({ field: "commission_ppm", number_value: 250 });
    expect(byField.get("traded_at")).toEqual({
      field: "traded_at",
      string_value: "1760000000000",
    });
    expect(byField.get("deleted")).toEqual({ field: "deleted", bool_value: false });

    const updateCall = server.calls.find((call) => call.name === "smartsheet.update_records");
    expect(updateCall?.args).toEqual({
      file_id: "file-1",
      sheet_id: "t-trades",
      records: [
        { record_id: "rec-1", field_values: [{ field: "deleted", bool_value: true }] },
      ],
    });
    expect(server.calls.some((call) => call.name === "smartsheet.delete_records")).toBe(false);
  });

  it("throws a distinct probe-mismatch error when readback differs, still cleaning up", async () => {
    const { server } = setupProbeServer({ readBackOverride: { price: 4.07 } });
    const client = makeClient(server);
    try {
      await client.probe("file-1", "t-trades", 1_760_000_000_000);
      throw new Error("expected rejection");
    } catch (error) {
      const mapped = expectTencentError(error);
      expect(mapped.kind).toBe("probe-mismatch");
      expect(mapped.message).toContain("price");
      expect(mapped.message).toContain("4.067");
    }
    expect(server.calls.some((call) => call.name === "smartsheet.update_records")).toBe(true);
  });

  it("keeps the probe row when update_records is unavailable (never hard-deletes)", async () => {
    const { server } = setupProbeServer({ includeUpdateTool: false });
    const client = makeClient(server);
    const result = await client.probe("file-1", "t-trades", 1_760_000_000_000);
    expect(result.cleanup).toBe("kept");
    expect(result.cleanupNote).toContain("update_records");
    expect(server.calls.some((call) => call.name === "smartsheet.delete_records")).toBe(false);
  });

  it("validates fields before writing and rejects wrong decimals", async () => {
    const { server } = setupProbeServer({
      fieldsOverride: {
        price: { property_currency: { currency_type: 1, decimal_places: 2 } },
      },
    });
    const client = makeClient(server);
    await expect(client.probe("file-1", "t-trades")).rejects.toMatchObject({
      kind: "schema",
    });
    expect(server.calls.some((call) => call.name === "smartsheet.add_records")).toBe(false);
  });
});
