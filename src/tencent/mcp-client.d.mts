// Type declarations for the vendored pwa-plus MCP client (mcp-client.mjs).

export const MODERN_VERSION: string;
export const LEGACY_VERSION: string;
export const LEGACY_VERSIONS: string[];
export const DEFAULT_CLIENT_INFO: { name: string; version: string };
export const DEFAULT_TIMEOUTS: {
  discover: number;
  initialize: number;
  list: number;
  call: number;
};

export interface McpTransportRequest {
  method: string;
  url: string;
  headers: Record<string, string>;
  body: string;
  timeout: number;
}

export interface McpTransportResponse {
  status: number;
  headers?: Record<string, string> | Array<{ name?: string; key?: string; value: string }>;
  body?: string;
}

export type McpTransport = (request: McpTransportRequest) => Promise<McpTransportResponse>;

export interface McpTool {
  name: string;
  description?: string;
  inputSchema?: Record<string, unknown>;
  [key: string]: unknown;
}

export interface McpSessionState {
  era: string;
  version: string | null;
  sessionId: string | null;
  serverInfo: unknown;
  capabilities: Record<string, unknown>;
  supportedVersions: string[];
  instructions?: string;
  tools: McpTool[];
  rejectedTools: unknown[];
  toolsTruncated: boolean;
}

export class McpError extends Error {
  kind: string;
  status?: number;
  headers?: Record<string, string>;
  body?: string;
  parsed?: unknown;
  code?: number;
  data?: unknown;
  constructor(message?: string, options?: Record<string, unknown>);
}

export class McpRpcError extends McpError {
  constructor(rpcError: { code?: number; message?: string; data?: unknown }, res: unknown, context?: string);
}
export class McpHttpError extends McpError {
  constructor(message: string, res: unknown);
}
export class McpNoResponseError extends McpError {
  constructor(method: string, res: unknown);
}

export interface McpSessionOptions {
  endpoint: string;
  transport: McpTransport;
  authHeaders?: Record<string, string>;
  clientInfo?: { name: string; version: string };
  timeouts?: Partial<typeof DEFAULT_TIMEOUTS>;
  era?: "auto" | "modern" | "legacy";
  version?: string;
  onEvent?: (event: unknown) => void;
}

export class McpSession {
  era: string;
  version: string | null;
  sessionId: string | null;
  serverInfo: unknown;
  tools: McpTool[];
  constructor(options: McpSessionOptions);
  readonly state: McpSessionState;
  connect(): Promise<McpSessionState>;
  listTools(): Promise<{
    tools: McpTool[];
    rejected: unknown[];
    truncated: boolean;
  }>;
  callTool(name: string, args?: Record<string, unknown>): Promise<unknown>;
  raw(method: string, params?: Record<string, unknown>): Promise<unknown>;
  request(
    method: string,
    params?: Record<string, unknown>,
    options?: Record<string, unknown>,
  ): Promise<unknown>;
}

export function buildRequest(options: Record<string, unknown>): {
  headers: Record<string, string>;
  body: string;
};
export function parseHttpResponse(options: Record<string, unknown>): unknown;
export function detectEra(options: Record<string, unknown>): {
  era: string;
  version?: string;
  supported?: string[];
  reason?: string;
};
export function filterTools(tools: unknown): {
  tools: McpTool[];
  rejected: unknown[];
};
export function headerValue(
  headers: Record<string, string> | undefined,
  name: string,
): string | undefined;
