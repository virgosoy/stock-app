// Vendored fixed copy from pwa-plus (web/mcp/mcp-client.mjs).
// Source: https://github.com/virgosoy/pwa-plus @ cb221913b50377888a407dae559aa1ac0429b51b (2026-12-17)
// Do not edit in place; re-vendor and re-run tests when updating.
//
// MCP client logic for the pwa-plus bridge test sub-app.
// Pure functions only: no DOM, no network. The page supplies the transport.

export const MODERN_VERSION = "2026-07-28";
export const LEGACY_VERSION = "2025-11-25";
export const LEGACY_VERSIONS = [
  "2025-11-25",
  "2025-06-18",
  "2025-03-26",
];
export const DEFAULT_CLIENT_INFO = { name: "pwa-plus-mcp", version: "1.0.0" };
export const DEFAULT_TIMEOUTS = {
  discover: 10000,
  initialize: 15000,
  list: 20000,
  call: 60000,
};

const MODERN_NAME_METHODS = new Set(["tools/call", "resources/read", "prompts/get"]);
const HEADER_TOKEN = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;
const BASE64_SENTINEL = /^=\?base64\?[\s\S]*\?=$/;

/** Case-insensitive response header lookup. */
export function headerValue(headers, name) {
  if (!headers) return undefined;
  const lower = name.toLowerCase();
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === lower) return value;
  }
  return undefined;
}

/** Encode a value for `Mcp-Name` / `Mcp-Param-*` when it is not header-safe. */
export function encodeHeaderValue(value) {
  const text = String(value);
  const safe =
    /^[\x20-\x7E\t]+$/.test(text) &&
    text === text.trim() &&
    !BASE64_SENTINEL.test(text);
  return safe ? text : `=?base64?${base64Utf8(text)}?=`;
}

/**
 * Build the HTTP request for one JSON-RPC message.
 * `params` is the JSON-RPC params object without `_meta`; this function adds
 * the modern-era `_meta` and the transport headers.
 */
export function buildRequest({
  era,
  version,
  sessionId = null,
  id,
  method,
  params = {},
  name,
  tool,
  args,
  authHeaders = {},
  clientInfo = DEFAULT_CLIENT_INFO,
  notification = false,
} = {}) {
  if (!method) throw new TypeError("buildRequest requires a method");

  const headers = {
    "Content-Type": "application/json",
    Accept: "application/json, text/event-stream",
    ...authHeaders,
  };

  const derivedName =
    method === "tools/call" || method === "prompts/get"
      ? params?.name
      : method === "resources/read"
        ? params?.uri
        : undefined;
  const effectiveName = name ?? derivedName;
  const effectiveArgs =
    args ?? (method === "tools/call" ? params?.arguments : undefined);

  let outParams = params ? { ...params } : {};

  if (era === "modern") {
    headers["MCP-Protocol-Version"] = version;
    headers["Mcp-Method"] = method;
    if (MODERN_NAME_METHODS.has(method) && effectiveName != null) {
      headers["Mcp-Name"] = encodeHeaderValue(effectiveName);
    }
    if (method === "tools/call" && tool) {
      const extracted = extractMcpParamHeaders(tool, effectiveArgs ?? {});
      if (extracted.errors.length > 0) {
        throw new McpError(
          `x-mcp-header 参数无法发送：${extracted.errors
            .map((item) => `${item.name}（${item.reason}）`)
            .join("；")}`,
          { kind: "header" },
        );
      }
      Object.assign(headers, extracted.headers);
    }
    outParams = {
      ...outParams,
      _meta: {
        "io.modelcontextprotocol/protocolVersion": version,
        "io.modelcontextprotocol/clientInfo": clientInfo,
        "io.modelcontextprotocol/clientCapabilities": {},
      },
    };
  } else if (era === "legacy") {
    if (method !== "initialize" && version) {
      headers["MCP-Protocol-Version"] = version;
    }
    if (sessionId) headers["Mcp-Session-Id"] = sessionId;
  } else {
    throw new TypeError(`Unknown era: ${era}`);
  }

  const body = { jsonrpc: "2.0", method };
  if (!notification) body.id = id;
  if (!notification || Object.keys(outParams).length > 0) {
    body.params = outParams;
  }

  return { headers, body: JSON.stringify(body) };
}

/**
 * Read the `x-mcp-header` annotations reachable through `properties` chains
 * and turn the matching argument values into `Mcp-Param-*` headers.
 */
export function extractMcpParamHeaders(tool, args = {}) {
  const headers = {};
  const errors = [];
  const schema = tool?.inputSchema;
  if (!schema || typeof schema !== "object") return { headers, errors };

  const walk = (node, path) => {
    if (!node || typeof node !== "object" || !node.properties) return;
    for (const [key, prop] of Object.entries(node.properties)) {
      if (!prop || typeof prop !== "object") continue;
      const propPath = [...path, key];
      const propValue = valueAt(args, propPath);

      if (Object.prototype.hasOwnProperty.call(prop, "x-mcp-header")) {
        const reason = validateAnnotation(prop["x-mcp-header"], prop);
        if (reason) {
          errors.push({ name: String(prop["x-mcp-header"]), reason });
        } else if (propValue !== undefined && propValue !== null) {
          const converted = convertValue(prop, propValue);
          if ("error" in converted) {
            errors.push({ name: prop["x-mcp-header"], reason: converted.error });
          } else {
            headers[`Mcp-Param-${prop["x-mcp-header"]}`] =
              encodeHeaderValue(converted.value);
          }
        }
      }

      if (propValue !== undefined && propValue !== null) {
        walk(prop, propPath);
      }
    }
  };

  walk(schema, []);
  return { headers, errors };
}

/**
 * Reject tools whose `x-mcp-header` annotations break the transport rules.
 * The UI lists the rejected tools instead of hiding them.
 */
export function filterTools(tools) {
  const valid = [];
  const rejected = [];
  for (const tool of tools ?? []) {
    const reason = validateToolDefinition(tool);
    if (reason) rejected.push({ name: tool?.name ?? "(unnamed)", reason });
    else valid.push(tool);
  }
  return { tools: valid, rejected };
}

/**
 * Parse an SSE body into events. Comments are ignored; multiple `data:`
 * lines join with `\n`. A final event without a trailing blank line is kept,
 * because the bridge hands us a buffered body.
 */
export function parseSse(text) {
  const events = [];
  let eventName = null;
  let eventId = null;
  let dataLines = [];
  let sawField = false;

  const flush = () => {
    if (!sawField) return;
    events.push({ event: eventName, id: eventId, data: dataLines.join("\n") });
    eventName = null;
    eventId = null;
    dataLines = [];
    sawField = false;
  };

  for (const line of String(text ?? "")
    .replace(/^﻿/, "")
    .split(/\r\n|\r|\n/)) {
    if (line === "") {
      flush();
      continue;
    }
    if (line.startsWith(":")) continue; // comment / keepalive

    const colon = line.indexOf(":");
    const field = colon === -1 ? line : line.slice(0, colon);
    let value = colon === -1 ? "" : line.slice(colon + 1);
    if (value.startsWith(" ")) value = value.slice(1);

    sawField = true;
    if (field === "event") eventName = value;
    else if (field === "id") eventId = value;
    else if (field === "data") dataLines.push(value);
    // `retry` and unknown fields are ignored.
  }
  flush();
  return events;
}

/**
 * Interpret an HTTP response from the bridge. Returns the JSON-RPC response
 * whose id matches `requestId` (null for notifications), plus every message
 * and SSE event for the log.
 */
export function parseHttpResponse({
  status,
  headers = {},
  body = "",
  requestId = null,
}) {
  const text = typeof body === "string" ? body : String(body ?? "");
  const contentType = headerValue(headers, "content-type") ?? "";
  const trimmed = text.trim();

  if (trimmed === "") {
    return {
      kind: "empty",
      status,
      contentType,
      messages: [],
      events: [],
      response: null,
    };
  }

  const lowerType = contentType.toLowerCase();
  const isSse = lowerType.includes("text/event-stream") || looksLikeSse(text);

  if (isSse) {
    const events = parseSse(text);
    const messages = [];
    for (const event of events) {
      const data = event.data;
      if (!data || data.trim() === "") continue;
      try {
        const parsed = JSON.parse(data);
        messages.push(
          parsed && typeof parsed === "object" ? parsed : { raw: data },
        );
      } catch {
        messages.push({ raw: data, parseError: true });
      }
    }
    return {
      kind: "sse",
      status,
      contentType,
      events,
      messages,
      response:
        requestId == null ? null : findResponse(messages, requestId),
    };
  }

  if (
    lowerType.includes("application/json") ||
    trimmed.startsWith("{") ||
    trimmed.startsWith("[")
  ) {
    let parsed;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      return {
        kind: "invalid",
        status,
        contentType,
        events: [],
        messages: [],
        response: null,
        parseError: "响应不是合法 JSON",
      };
    }
    const messages = Array.isArray(parsed) ? parsed : [parsed];
    return {
      kind: "json",
      status,
      contentType,
      events: [],
      messages,
      response:
        requestId == null ? null : findResponse(messages, requestId),
    };
  }

  return {
    kind: "text",
    status,
    contentType,
    events: [],
    messages: [],
    response: null,
  };
}

/** Pick the modern revision from a server's `supported` list, if present. */
export function selectModernVersion(supported = []) {
  return supported.includes(MODERN_VERSION) ? MODERN_VERSION : null;
}

/**
 * Decide which era a server speaks from the `server/discover` probe.
 * HTTP clients fall back to `initialize` when a modern request gets a
 * non-modern 4xx; auth and server errors are not era signals.
 */
export function detectEra({ status, parsed }) {
  const response = parsed?.response;

  if (response?.result) {
    const supported = response.result.supportedVersions ?? [];
    const version = selectModernVersion(supported) ?? MODERN_VERSION;
    return {
      era: "modern",
      version,
      supported,
      reason: "server/discover 成功",
    };
  }

  const error = response?.error;
  if (error?.code === -32022) {
    const supported = error.data?.supported ?? [];
    const version = selectModernVersion(supported);
    if (version) {
      return { era: "modern", version, supported, reason: "版本协商成功" };
    }
    return { era: "legacy", supported, reason: "服务端不支持 modern 版本" };
  }

  if (error?.code === -32020 || error?.code === -32021) {
    return {
      era: "modern",
      version: MODERN_VERSION,
      supported: [],
      reason: `modern 错误 ${error.code}`,
    };
  }

  if (status === 401 || status === 403) {
    return { era: "unknown", reason: `鉴权失败 HTTP ${status}` };
  }
  if (status >= 500) {
    return { era: "unknown", reason: `服务端错误 HTTP ${status}` };
  }
  if ([400, 404, 405, 406, 415].includes(status)) {
    return { era: "legacy", reason: `modern 探测返回 HTTP ${status}` };
  }
  if (status >= 400) {
    return { era: "unknown", reason: `HTTP ${status}（不是代际信号）` };
  }
  return { era: "legacy", reason: "modern 探测被拒绝" };
}

function findResponse(messages, requestId) {
  return (
    messages.find(
      (message) =>
        message &&
        typeof message === "object" &&
        (Object.prototype.hasOwnProperty.call(message, "result") ||
          Object.prototype.hasOwnProperty.call(message, "error")) &&
        idsEqual(message.id, requestId),
    ) ?? null
  );
}

function idsEqual(a, b) {
  return a != null && b != null && String(a) === String(b);
}

function looksLikeSse(text) {
  return /^(?:data|event|id|retry):/m.test(text);
}

function withTimeout(promise, milliseconds, makeError) {
  if (!Number.isFinite(milliseconds) || milliseconds <= 0) return promise;
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(makeError()), milliseconds);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

function validateToolDefinition(tool) {
  if (!tool || typeof tool !== "object") return "工具定义不是对象";
  if (typeof tool.name !== "string" || tool.name.length === 0) {
    return "工具缺少 name";
  }

  const seen = new Set();
  for (const annotation of collectAnnotations(tool.inputSchema)) {
    if (!annotation.reachable) {
      return `x-mcp-header「${annotation.name}」只能标在可通过 properties 链静态到达的属性上`;
    }
    const reason = validateAnnotation(annotation.name, annotation.prop);
    if (reason) return reason;
    const lower = String(annotation.name).toLowerCase();
    if (seen.has(lower)) {
      return `x-mcp-header「${annotation.name}」重复`;
    }
    seen.add(lower);
  }
  return null;
}

function collectAnnotations(schema) {
  const found = [];
  const walk = (node, reachable) => {
    if (!node || typeof node !== "object") return;

    if (node.properties && typeof node.properties === "object") {
      for (const prop of Object.values(node.properties)) {
        if (!prop || typeof prop !== "object") continue;
        if (Object.prototype.hasOwnProperty.call(prop, "x-mcp-header")) {
          found.push({ name: prop["x-mcp-header"], prop, reachable });
        }
        walk(prop, reachable);
      }
    }

    if (node.items) walk(node.items, false);
    for (const key of ["oneOf", "anyOf", "allOf", "not", "if", "then", "else"]) {
      const child = node[key];
      if (Array.isArray(child)) child.forEach((item) => walk(item, false));
      else if (child) walk(child, false);
    }
  };
  walk(schema, true);
  return found;
}

function validateAnnotation(name, prop) {
  if (typeof name !== "string" || name.length === 0) {
    return "x-mcp-header 必须是非空字符串";
  }
  if (!HEADER_TOKEN.test(name)) {
    return "x-mcp-header 不是合法的 HTTP header 名称";
  }
  if (
    prop.type !== "string" &&
    prop.type !== "integer" &&
    prop.type !== "boolean"
  ) {
    return "x-mcp-header 只能标在 string、integer 或 boolean 参数上";
  }
  return null;
}

function convertValue(prop, value) {
  if (prop.type === "string") {
    return typeof value === "string"
      ? { value }
      : { error: "参数值不是字符串" };
  }
  if (prop.type === "integer") {
    return Number.isSafeInteger(value)
      ? { value: String(value) }
      : { error: "整数参数必须是安全范围内的整数" };
  }
  if (prop.type === "boolean") {
    return typeof value === "boolean"
      ? { value: value ? "true" : "false" }
      : { error: "参数值不是布尔" };
  }
  return { error: "不支持的参数类型" };
}

function valueAt(root, path) {
  let current = root;
  for (const key of path) {
    if (current === null || typeof current !== "object") return undefined;
    current = current[key];
  }
  return current;
}

function base64Utf8(text) {
  const bytes = new TextEncoder().encode(text);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

/* ------------------------------------------------------------------------- */
/* Session                                                                   */
/* ------------------------------------------------------------------------- */

export class McpError extends Error {
  constructor(
    message,
    { kind = "error", status, headers, body, parsed, code, data } = {},
  ) {
    super(message);
    this.name = "McpError";
    this.kind = kind;
    this.status = status;
    this.headers = headers;
    this.body = body;
    this.parsed = parsed;
    this.code = code;
    this.data = data;
  }
}

export class McpRpcError extends McpError {
  constructor(rpcError, res, context) {
    const detail = rpcError?.message ? `: ${rpcError.message}` : "";
    super(
      `${context ? `${context}：` : ""}MCP 错误 ${rpcError?.code}${detail}`,
      {
        kind: "rpc",
        status: res?.status,
        headers: res?.headers,
        body: res?.body,
        parsed: res?.parsed,
        code: rpcError?.code,
        data: rpcError?.data,
      },
    );
    this.name = "McpRpcError";
  }
}

export class McpHttpError extends McpError {
  constructor(message, res) {
    super(message, {
      kind: "http",
      status: res?.status,
      headers: res?.headers,
      body: res?.body,
      parsed: res?.parsed,
    });
    this.name = "McpHttpError";
  }
}

export class McpNoResponseError extends McpError {
  constructor(method, res) {
    super(
      `没有收到 ${method} 的响应（HTTP ${res?.status ?? "?"}）。服务器可能没有在最终响应后关闭事件流。`,
      {
        kind: "no-response",
        status: res?.status,
        headers: res?.headers,
        body: res?.body,
        parsed: res?.parsed,
      },
    );
    this.name = "McpNoResponseError";
  }
}

function normalizeTransportError(error, method) {
  if (error instanceof McpError) return error;
  const message = error?.message ?? String(error);
  let kind = "network";
  if (/timed?\s*out|timeout|超时/i.test(message)) kind = "timeout";
  else if (
    /bridge/i.test(message) ||
    /Unknown bridge action|capability is unavailable/i.test(message)
  ) {
    kind = "bridge";
  }
  const normalized = new McpError(message, { kind });
  normalized.name = "McpTransportError";
  normalized.method = method;
  return normalized;
}

/**
 * One connection to one MCP endpoint. `transport` is supplied by the page:
 * it receives `{ method: "POST", url, headers, body, timeout }` and resolves
 * to `{ status, headers, body }`. Tests use a fake transport.
 */
export class McpSession {
  constructor({
    endpoint,
    transport,
    authHeaders = {},
    clientInfo = DEFAULT_CLIENT_INFO,
    timeouts = {},
    era = "auto",
    version,
    onEvent = () => {},
  }) {
    if (!endpoint) throw new TypeError("McpSession requires an endpoint");
    if (typeof transport !== "function") {
      throw new TypeError("McpSession requires a transport function");
    }
    this.endpoint = endpoint;
    this.transport = transport;
    this.authHeaders = authHeaders;
    this.clientInfo = clientInfo;
    this.timeouts = { ...DEFAULT_TIMEOUTS, ...timeouts };
    this.era = era;
    this.version = version ?? null;
    this.sessionId = null;
    this.serverInfo = null;
    this.capabilities = {};
    this.supportedVersions = [];
    this.instructions = undefined;
    this.tools = [];
    this.rejectedTools = [];
    this.toolsTruncated = false;
    this.toolMap = new Map();
    this.onEvent = onEvent;
    this.nextId = 1;
    this.sessionEpoch = 0;
  }

  get state() {
    return {
      era: this.era,
      version: this.version,
      sessionId: this.sessionId,
      serverInfo: this.serverInfo,
      capabilities: this.capabilities,
      supportedVersions: this.supportedVersions,
      instructions: this.instructions,
      tools: this.tools,
      rejectedTools: this.rejectedTools,
      toolsTruncated: this.toolsTruncated,
    };
  }

  async connect() {
    if (this.era === "modern") {
      await this.#connectModern(this.version ?? MODERN_VERSION);
      return this.state;
    }
    if (this.era === "legacy") {
      this.version = this.version ?? LEGACY_VERSION;
      await this.#connectLegacy();
      return this.state;
    }
    if (this.era !== "auto") throw new TypeError(`Unknown era: ${this.era}`);

    const probeId = this.nextId++;
    const probe = await this.#send({
      era: "modern",
      version: MODERN_VERSION,
      id: probeId,
      method: "server/discover",
      params: {},
      timeout: this.timeouts.discover,
    });
    const detected = detectEra({ status: probe.status, parsed: probe.parsed });
    this.#emit({ type: "era", ...detected });

    if (detected.era === "modern") {
      this.era = "modern";
      this.version = detected.version;
      if (probe.parsed.response?.result) {
        this.#applyDiscover(probe.parsed.response.result);
      } else {
        await this.#connectModern(detected.version);
      }
      return this.state;
    }

    if (detected.era === "legacy") {
      this.era = "legacy";
      this.version = LEGACY_VERSION;
      await this.#connectLegacy();
      return this.state;
    }

    throw new McpError(detected.reason ?? "无法判断 MCP 代际", {
      kind: "era",
      status: probe.status,
      headers: probe.headers,
      body: probe.body,
      parsed: probe.parsed,
    });
  }

  async listTools() {
    const tools = [];
    const rejected = [];
    let cursor;
    let truncated = false;

    let page = 0;
    while (page < 20) {
      const epoch = this.sessionEpoch;
      const params = cursor ? { cursor } : {};
      const result = await this.request("tools/list", params, {
        timeout: this.timeouts.list,
      });

      if (this.sessionEpoch !== epoch) {
        // A legacy session expired mid-pagination. Cursors belong to the
        // session that issued them, so restart from the first page.
        tools.length = 0;
        rejected.length = 0;
        cursor = undefined;
        page = 0;
        continue;
      }

      const filtered = filterTools(result?.tools ?? []);
      tools.push(...filtered.tools);
      rejected.push(...filtered.rejected);

      if (!result?.nextCursor) {
        cursor = undefined;
        break;
      }
      cursor = result.nextCursor;
      page += 1;
      if (page === 20) truncated = true;
    }

    this.tools = tools;
    this.rejectedTools = rejected;
    this.toolsTruncated = truncated;
    this.toolMap = new Map(tools.map((tool) => [tool.name, tool]));
    return { tools, rejected, truncated };
  }

  async callTool(name, args = {}) {
    if (typeof name !== "string" || name.length === 0) {
      throw new TypeError("callTool requires a tool name");
    }
    const tool = this.toolMap.get(name);
    return this.request(
      "tools/call",
      { name, arguments: args },
      { timeout: this.timeouts.call, name, tool, args },
    );
  }

  /** Send an arbitrary JSON-RPC method through the current era. */
  async raw(method, params = {}) {
    const timeout =
      method === "tools/call" ? this.timeouts.call : this.timeouts.list;
    return this.request(method, params, { timeout });
  }

  async request(method, params = {}, options = {}) {
    try {
      return await this.#requestOnce(method, params, options);
    } catch (error) {
      if (
        !options._noReinit &&
        this.era === "legacy" &&
        this.sessionId &&
        error?.status === 404
      ) {
        this.#emit({ type: "note", message: "会话已过期，重新 initialize" });
        this.sessionId = null;
        await this.#connectLegacy();
        return this.request(method, params, { ...options, _noReinit: true });
      }
      throw error;
    }
  }

  async #requestOnce(
    method,
    params = {},
    { timeout = 30000, notification = false, name, tool, args } = {},
  ) {
    const id = notification ? null : this.nextId++;
    const effectiveName =
      name ?? (method === "tools/call" ? params?.name : undefined);
    const effectiveArgs =
      args ?? (method === "tools/call" ? params?.arguments : undefined);
    const effectiveTool =
      tool ?? (effectiveName ? this.toolMap.get(effectiveName) : undefined);

    const result = await this.#send({
      era: this.era,
      version: this.version,
      sessionId: this.sessionId,
      id,
      method,
      params,
      notification,
      name: effectiveName,
      tool: effectiveTool,
      args: effectiveArgs,
      timeout,
    });

    if (notification) {
      if (result.status >= 200 && result.status < 300) return null;
      throw new McpHttpError(`通知被拒绝：HTTP ${result.status}`, result);
    }

    if (result.parsed.response?.error) {
      throw new McpRpcError(result.parsed.response.error, result);
    }
    if (!result.parsed.response) {
      if (result.status >= 400) {
        throw new McpHttpError(`HTTP ${result.status}`, result);
      }
      throw new McpNoResponseError(method, result);
    }
    if (result.status >= 400) {
      throw new McpHttpError(`HTTP ${result.status}`, result);
    }
    return result.parsed.response.result;
  }

  async #send({
    era,
    version,
    sessionId,
    id,
    method,
    params = {},
    notification = false,
    name,
    tool,
    args,
    timeout,
  }) {
    const { headers, body } = buildRequest({
      era,
      version,
      sessionId,
      id,
      method,
      params,
      notification,
      name,
      tool,
      args,
      authHeaders: this.authHeaders,
      clientInfo: this.clientInfo,
    });

    this.#emit({ type: "request", method, id, headers, body, timeout });
    const started = Date.now();
    let response;
    try {
      response = await withTimeout(
        this.transport({
          method: "POST",
          url: this.endpoint,
          headers,
          body,
          timeout,
        }),
        timeout,
        () =>
          new McpError(`请求超时（${timeout} ms）`, {
            kind: "timeout",
            method,
          }),
      );
    } catch (error) {
      const normalized = normalizeTransportError(error, method);
      this.#emit({
        type: "transport-error",
        method,
        error: normalized,
        elapsed: Date.now() - started,
      });
      throw normalized;
    }

    const elapsed = Date.now() - started;
    if (!response || typeof response !== "object") {
      throw new McpError("传输层没有返回响应对象", {
        kind: "network",
        method,
      });
    }
    const parsed = parseHttpResponse({
      status: response.status,
      headers: response.headers,
      body: response.body,
      requestId: notification ? null : id,
    });
    const result = {
      status: response.status,
      headers: response.headers ?? {},
      body: response.body ?? "",
      elapsed,
      parsed,
    };
    this.#emit({ type: "response", method, id, ...result });
    return result;
  }

  async #connectModern(version) {
    this.era = "modern";
    this.version = version;

    const id = this.nextId++;
    const probe = await this.#send({
      era: "modern",
      version,
      id,
      method: "server/discover",
      params: {},
      timeout: this.timeouts.discover,
    });

    const error = probe.parsed.response?.error;
    if (error) {
      if (error.code === -32022) {
        const supported = error.data?.supported ?? [];
        const picked = selectModernVersion(supported);
        if (picked && picked !== version) {
          return this.#connectModern(picked);
        }
        throw new McpRpcError(error, probe, "服务端不支持 modern 协议");
      }
      throw new McpRpcError(
        error,
        probe,
        probe.status === 404 ? "服务端可能是 legacy，请切换代际" : undefined,
      );
    }

    const result = probe.parsed.response?.result;
    if (!result) {
      if (probe.status >= 400) {
        throw new McpHttpError(
          `server/discover 返回 HTTP ${probe.status}`,
          probe,
        );
      }
      throw new McpNoResponseError("server/discover", probe);
    }

    this.#applyDiscover(result);
    return this.state;
  }

  #applyDiscover(result) {
    this.supportedVersions =
      result.supportedVersions ?? this.supportedVersions;
    this.capabilities = result.capabilities ?? this.capabilities;
    this.serverInfo =
      result._meta?.["io.modelcontextprotocol/serverInfo"] ??
      this.serverInfo;
    this.instructions = result.instructions ?? this.instructions;
  }

  async #connectLegacy() {
    this.era = "legacy";
    this.version = this.version ?? LEGACY_VERSION;

    const id = this.nextId++;
    const init = await this.#send({
      era: "legacy",
      version: this.version,
      sessionId: null,
      id,
      method: "initialize",
      params: {
        protocolVersion: this.version,
        capabilities: {},
        clientInfo: this.clientInfo,
      },
      timeout: this.timeouts.initialize,
    });

    const error = init.parsed.response?.error;
    if (error) {
      if (error.code === -32602 && Array.isArray(error.data?.supported)) {
        const supported = error.data.supported.filter((value) =>
          LEGACY_VERSIONS.includes(value),
        );
        const picked = LEGACY_VERSIONS.find((value) =>
          supported.includes(value),
        );
        if (picked && picked !== this.version) {
          this.version = picked;
          return this.#connectLegacy();
        }
      }
      throw new McpRpcError(
        error,
        init,
        init.status === 404 ? "服务端可能是 modern，请切换代际" : undefined,
      );
    }

    const result = init.parsed.response?.result;
    if (!result) {
      if (init.status >= 400) {
        throw new McpHttpError(`initialize 返回 HTTP ${init.status}`, init);
      }
      throw new McpNoResponseError("initialize", init);
    }

    this.version = result.protocolVersion || this.version;
    this.capabilities = result.capabilities ?? {};
    this.serverInfo = result.serverInfo ?? null;
    this.instructions = result.instructions;
    this.sessionId = headerValue(init.headers, "mcp-session-id") ?? null;
    this.sessionEpoch += 1;

    await this.request("notifications/initialized", undefined, {
      notification: true,
      timeout: this.timeouts.initialize,
      _noReinit: true,
    });

    return this.state;
  }

  #emit(event) {
    try {
      this.onEvent(event);
    } catch {
      // Logging must never break the session.
    }
  }
}

