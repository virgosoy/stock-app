import { getNativeBridge } from "../app/ui/bridge";
import {
  createBridgeGistTransport,
  createFetchGistTransport,
  GIST_REQUEST_TIMEOUT_MS,
  type GistHttpRequest,
  type GistHttpResponse,
  type GistHttpTransport,
} from "./transport";

export const GIST_API_URL = "https://api.github.com/gists";
export const GIST_BACKUP_FILENAME = "stock-app-backup.json";
const GITHUB_API_VERSION = "2022-11-28";
const DEFAULT_DESCRIPTION = "stock-app 自动备份";

export interface GistPushRequest {
  token: string;
  gistId?: string;
  content: string;
  description?: string;
}

export interface GistPushResult {
  gistId: string;
  created: boolean;
}

export interface GistFetchRequest {
  token: string;
  gistId: string;
}

/** 把 token 从任意错误文本中抹掉，避免从提示或日志泄露。 */
export function redactToken(text: string, token?: string): string {
  let result = text;
  if (token) {
    result = result.split(token).join("***");
  }
  return result
    .replace(/\bgh[pousr]_[A-Za-z0-9_]{16,}\b/g, "***")
    .replace(/\bgithub_pat_[A-Za-z0-9_]{16,}\b/g, "***")
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, "Bearer ***");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseJsonObject(body: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(body);
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function validateRawUrl(rawUrl: string): string {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new Error("Gist 备份文件地址无效");
  }
  if (url.protocol !== "https:" || url.hostname !== "gist.githubusercontent.com") {
    throw new Error("Gist 备份文件地址不受信任");
  }
  return url.toString();
}

export class GistClient {
  constructor(
    private readonly transport: GistHttpTransport,
    private readonly timeoutMs: number = GIST_REQUEST_TIMEOUT_MS,
  ) {}

  async push(request: GistPushRequest): Promise<GistPushResult> {
    const token = request.token.trim();
    if (!token) throw new Error("请先填写 GitHub PAT");
    const gistId = request.gistId?.trim() ?? "";
    const created = gistId === "";
    const payload = created
      ? {
          description: request.description ?? DEFAULT_DESCRIPTION,
          public: false,
          files: { [GIST_BACKUP_FILENAME]: { content: request.content } },
        }
      : {
          files: { [GIST_BACKUP_FILENAME]: { content: request.content } },
        };
    const httpRequest: GistHttpRequest = {
      method: created ? "POST" : "PATCH",
      url: created
        ? GIST_API_URL
        : `${GIST_API_URL}/${encodeURIComponent(gistId)}`,
      headers: this.headers(token, true),
      body: JSON.stringify(payload),
      timeoutMs: this.timeoutMs,
    };
    const response = await this.send(httpRequest, token);
    if (!this.isSuccess(response.status)) {
      this.failForStatus(response, token, "push");
    }
    const json = parseJsonObject(response.body);
    if (!json) throw new Error("GitHub 返回格式异常");
    if (created) {
      const id = json.id;
      if (typeof id !== "string" || id.trim() === "") {
        throw new Error("GitHub 返回格式异常（缺少 Gist ID）");
      }
      return { gistId: id, created: true };
    }
    const returnedId = typeof json.id === "string" && json.id.trim() ? json.id : gistId;
    return { gistId: returnedId, created: false };
  }

  async fetch(request: GistFetchRequest): Promise<string> {
    const token = request.token.trim();
    if (!token) throw new Error("请先填写 GitHub PAT");
    const gistId = request.gistId.trim();
    if (!gistId) throw new Error("还没有 Gist ID，请先完成一次备份");
    const response = await this.send(
      {
        method: "GET",
        url: `${GIST_API_URL}/${encodeURIComponent(gistId)}`,
        headers: this.headers(token, false),
        timeoutMs: this.timeoutMs,
      },
      token,
    );
    if (!this.isSuccess(response.status)) {
      this.failForStatus(response, token, "fetch");
    }
    const json = parseJsonObject(response.body);
    if (!json) throw new Error("GitHub 返回格式异常");
    const files = json.files;
    if (!isRecord(files)) throw new Error("GitHub 返回格式异常");
    const file = files[GIST_BACKUP_FILENAME];
    if (!isRecord(file)) {
      throw new Error(`Gist 中缺少备份文件 ${GIST_BACKUP_FILENAME}`);
    }
    if (typeof file.content === "string" && file.truncated !== true) {
      return file.content;
    }
    if (typeof file.raw_url === "string" && file.raw_url) {
      // 只允许 GitHub 官方 raw 主机，且不向该地址发送 PAT。
      const rawUrl = validateRawUrl(file.raw_url);
      const raw = await this.send(
        {
          method: "GET",
          url: rawUrl,
          timeoutMs: this.timeoutMs,
        },
        token,
      );
      if (!this.isSuccess(raw.status)) {
        this.failForStatus(raw, token, "fetch");
      }
      return raw.body;
    }
    throw new Error("Gist 备份文件内容为空");
  }

  private headers(token: string, jsonBody: boolean): Record<string, string> {
    const headers: Record<string, string> = {
      Authorization: `Bearer ${token}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": GITHUB_API_VERSION,
    };
    if (jsonBody) headers["Content-Type"] = "application/json";
    return headers;
  }

  private isSuccess(status: number): boolean {
    return status >= 200 && status < 300;
  }

  private async send(
    request: GistHttpRequest,
    token: string,
  ): Promise<GistHttpResponse> {
    try {
      return await this.transport.request(request);
    } catch (error) {
      const raw = error instanceof Error ? error.message : String(error);
      const clean = redactToken(raw, token).trim();
      throw new Error(clean || "GitHub 请求失败（网络错误）");
    }
  }

  private failForStatus(
    response: GistHttpResponse,
    token: string,
    operation: "push" | "fetch",
  ): never {
    const status = response.status;
    const json = parseJsonObject(response.body);
    const apiMessage =
      typeof json?.message === "string"
        ? redactToken(json.message, token).slice(0, 200)
        : "";
    if (status === 401) {
      throw new Error("GitHub 认证失败（HTTP 401）：PAT 无效或已过期");
    }
    if (status === 403) {
      throw new Error("GitHub 拒绝访问（HTTP 403）：请确认 PAT 具有 gist 权限");
    }
    if (status === 404) {
      throw new Error(
        operation === "fetch"
          ? "Gist 不存在（HTTP 404）：请检查 Gist ID 与 PAT"
          : "Gist 不存在（HTTP 404）：请检查 Gist ID，或清空 Gist ID 重新创建",
      );
    }
    if (status === 422) {
      throw new Error(
        `GitHub 无法处理备份（HTTP 422）${apiMessage ? `：${apiMessage}` : ""}`,
      );
    }
    throw new Error(
      `GitHub API 错误（HTTP ${status}）${apiMessage ? `：${apiMessage}` : ""}`,
    );
  }
}

export function createDefaultGistClient(): GistClient {
  const bridge = getNativeBridge();
  return new GistClient(
    bridge
      ? createBridgeGistTransport(bridge)
      : createFetchGistTransport(),
  );
}
