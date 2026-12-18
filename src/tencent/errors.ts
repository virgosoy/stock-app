import { McpError } from "./mcp-client.mjs";

export type TencentErrorKind =
  | "desktop"
  | "bridge"
  | "config"
  | "auth"
  | "vip"
  | "timeout"
  | "sse"
  | "tools-missing"
  | "protocol"
  | "network"
  | "http"
  | "tool"
  | "invalid-response"
  | "schema"
  | "probe-mismatch"
  | "mirror-data";

export interface TencentErrorDetails {
  status?: number;
  code?: number;
}

export class TencentMcpError extends Error {
  readonly kind: TencentErrorKind;
  readonly status?: number;
  readonly code?: number;

  constructor(
    kind: TencentErrorKind,
    message: string,
    details: TencentErrorDetails = {},
  ) {
    super(message);
    this.name = "TencentMcpError";
    this.kind = kind;
    this.status = details.status;
    this.code = details.code;
  }
}

/** 把 token 从任意文本中抹掉，避免出现在提示、日志或页面源码里。 */
export function redactSecret(text: string, token?: string): string {
  let result = text;
  if (token) result = result.split(token).join("***");
  return result
    .replace(/Authorization:\s*[^\s"',}]+/gi, "Authorization: ***")
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer ***");
}

export function tencentErrorMessage(
  kind: TencentErrorKind,
  detail = "",
  status?: number,
): string {
  switch (kind) {
    case "desktop":
      return "桌面环境无法连接腾讯文档 MCP（CORS 限制）：请在 iOS 壳内使用；本地记录、导出与 Gist 备份不受影响";
    case "bridge":
      return `壳桥不支持 http_request 能力${detail ? `：${detail}` : ""}，请更新 iOS 壳`;
    case "config":
      return detail || "请先填写腾讯文档 Token 与文档 ID";
    case "auth":
      return "腾讯文档认证失败（401/400006）：MCP token 无效或已过期，请重新获取";
    case "vip":
      return "腾讯文档权限不足（400007）：需要腾讯文档超级会员";
    case "timeout":
      return "腾讯文档请求超时，请检查网络后重试";
    case "sse":
      return "腾讯文档 SSE 响应未关闭（壳桥为缓冲式读取）：未收到完整响应，请重试";
    case "tools-missing":
      return `腾讯文档 MCP 缺少所需工具${detail ? `：${detail}` : ""}`;
    case "protocol":
      return `腾讯文档 MCP 协议不兼容${detail ? `：${detail}` : ""}`;
    case "network":
      return `腾讯文档网络请求失败${detail ? `：${detail}` : ""}`;
    case "http":
      return `腾讯文档返回 HTTP ${status ?? "?"}${detail ? `：${detail}` : ""}`;
    case "tool":
      return `腾讯文档工具调用失败${detail ? `：${detail}` : ""}`;
    case "invalid-response":
      return `腾讯文档返回格式异常${detail ? `：${detail}` : ""}`;
    case "schema":
      return `腾讯文档表字段不符合要求${detail ? `：${detail}` : ""}`;
    case "probe-mismatch":
      return `探针读回不一致${detail ? `：${detail}` : ""}`;
    case "mirror-data":
      return `腾讯文档镜像数据校验失败${detail ? `：${detail}` : ""}`;
  }
}

export function tencentError(
  kind: TencentErrorKind,
  detail = "",
  details: TencentErrorDetails = {},
): TencentMcpError {
  const status = details.status;
  return new TencentMcpError(
    kind,
    tencentErrorMessage(kind, detail, status),
    details,
  );
}

function scanText(error: Record<string, unknown>): string {
  const pieces: string[] = [];
  for (const key of ["message", "body", "code", "data"]) {
    const value = error[key];
    if (value === undefined || value === null) continue;
    if (typeof value === "string") pieces.push(value);
    else if (typeof value === "number") pieces.push(String(value));
    else {
      try {
        pieces.push(JSON.stringify(value));
      } catch {
        // 忽略不可序列化的字段。
      }
    }
  }
  if (typeof error.parsed === "object" && error.parsed !== null) {
    try {
      pieces.push(JSON.stringify(error.parsed));
    } catch {
      // 忽略不可序列化的字段。
    }
  }
  return pieces.join("\n");
}

function detailOf(error: Record<string, unknown>, token?: string): string {
  const message = typeof error.message === "string" ? error.message : "";
  return redactSecret(message, token).trim().slice(0, 300);
}

export function classifyTencentError(
  error: unknown,
  token?: string,
): TencentMcpError {
  if (error instanceof TencentMcpError) {
    return new TencentMcpError(
      error.kind,
      redactSecret(error.message, token),
      { status: error.status, code: error.code },
    );
  }
  if (error instanceof McpError) {
    return classifyMcpError(error, token);
  }
  const raw =
    error instanceof Error
      ? redactSecret(error.message, token).trim()
      : redactSecret(String(error), token).trim();
  const lower = raw.toLowerCase();
  if (lower.includes("timeout") || lower.includes("timed out") || raw.includes("超时")) {
    return tencentError("timeout");
  }
  if (raw.includes("Unknown bridge action") || raw.includes("capability is unavailable")) {
    return tencentError("bridge", raw);
  }
  return tencentError("network", raw || "未知错误");
}

function classifyMcpError(error: McpError, token?: string): TencentMcpError {
  const record = error as unknown as Record<string, unknown>;
  const text = scanText(record);
  const detail = detailOf(record, token);
  const status = typeof error.status === "number" ? error.status : undefined;
  const code = typeof error.code === "number" ? error.code : undefined;

  if (text.includes("400007") || code === 400007) {
    return tencentError("vip", "", { status, code });
  }
  if (text.includes("400006") || code === 400006 || status === 401) {
    return tencentError("auth", "", { status, code });
  }
  if (
    code === -32601 ||
    /(?:tool|method).{0,40}(?:not\s+found|不存在|未注册)|未注册工具|未知工具|unknown tool/i.test(text)
  ) {
    return tencentError("tools-missing", detail, { status, code });
  }
  switch (error.kind) {
    case "timeout":
      return tencentError("timeout", "", { status });
    case "no-response":
      return tencentError("sse", "", { status });
    case "era":
      return tencentError("protocol", detail, { status });
    case "bridge":
      return tencentError("bridge", detail, { status });
    case "rpc":
      return tencentError("tool", detail, { status, code });
    case "http":
      return tencentError("http", detail, { status });
    case "network":
      return tencentError("network", detail);
    default:
      if (status !== undefined && status >= 400) {
        return tencentError("http", detail, { status });
      }
      return tencentError("tool", detail, { status });
  }
}
