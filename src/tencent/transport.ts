import type { NativeBridge } from "../app/ui/bridge";
import { getNativeBridge } from "../app/ui/bridge";
import {
  classifyTencentError,
  redactSecret,
  tencentError,
} from "./errors";
import type { McpTransport, McpTransportRequest, McpTransportResponse } from "./mcp-client.mjs";

export type { McpTransport, McpTransportRequest, McpTransportResponse };

const BRIDGE_TIMEOUT_BUFFER_MS = 1000;
const DEFAULT_BRIDGE_TIMEOUT_MS = 60_000;

function tokenFromHeaders(headers: Record<string, string>): string | undefined {
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === "authorization") {
      const trimmed = value.trim();
      const bearer = /^Bearer\s+(.+)$/i.exec(trimmed);
      return bearer ? bearer[1] : trimmed;
    }
  }
  return undefined;
}

function normalizeHeaders(raw: unknown): Record<string, string> {
  if (!raw) return {};
  if (Array.isArray(raw)) {
    const headers: Record<string, string> = {};
    for (const entry of raw) {
      if (!entry || typeof entry !== "object") continue;
      const record = entry as Record<string, unknown>;
      const name = record.name ?? record.key;
      if (typeof name === "string" && record.value !== undefined) {
        headers[name] = String(record.value);
      }
    }
    return headers;
  }
  if (typeof raw === "object") {
    const headers: Record<string, string> = {};
    for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
      if (value !== undefined && value !== null) headers[key] = String(value);
    }
    return headers;
  }
  return {};
}

export function createBridgeMcpTransport(bridge: NativeBridge): McpTransport {
  return async (
    request: McpTransportRequest,
  ): Promise<McpTransportResponse> => {
    const timeout = request.timeout ?? DEFAULT_BRIDGE_TIMEOUT_MS;
    const bridgeTimeout = timeout + BRIDGE_TIMEOUT_BUFFER_MS;
    const token = tokenFromHeaders(request.headers ?? {});
    let timer: ReturnType<typeof setTimeout> | undefined;
    const guard = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(
        () => reject(tencentError("timeout")),
        bridgeTimeout + BRIDGE_TIMEOUT_BUFFER_MS,
      );
    });
    let result: unknown;
    try {
      result = await Promise.race([
        bridge.postMessage({
          action: "http_request",
          payload: {
            method: request.method,
            url: request.url,
            headers: request.headers ?? {},
            body: request.body,
            timeout: bridgeTimeout,
          },
        }),
        guard,
      ]);
    } catch (error) {
      throw classifyTencentError(error, token);
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
    if (typeof result !== "object" || result === null) {
      throw tencentError("invalid-response", "桥返回格式异常");
    }
    const record = result as { status?: unknown; headers?: unknown; body?: unknown };
    const status = Number(record.status);
    if (!Number.isFinite(status)) {
      throw tencentError("invalid-response", "桥返回缺少 HTTP 状态");
    }
    const body = record.body === undefined || record.body === null
      ? ""
      : typeof record.body === "string"
        ? record.body
        : null;
    if (body === null) {
      throw tencentError("invalid-response", "桥返回 body 不是文本");
    }
    return {
      status,
      headers: normalizeHeaders(record.headers),
      body: redactSecret(body, token),
    };
  };
}

export function createDefaultMcpTransport(
  bridge: NativeBridge | null = getNativeBridge(),
): McpTransport {
  if (bridge) return createBridgeMcpTransport(bridge);
  return async () => {
    throw tencentError("desktop");
  };
}
