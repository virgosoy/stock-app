import type { NativeBridge } from "../app/ui/bridge";

export const GIST_REQUEST_TIMEOUT_MS = 15_000;
export const GIST_BRIDGE_TIMEOUT_MS = 16_000;

export type GistHttpMethod = "GET" | "POST" | "PATCH";

export interface GistHttpRequest {
  method: GistHttpMethod;
  url: string;
  headers?: Record<string, string>;
  body?: string;
  timeoutMs?: number;
}

export interface GistHttpResponse {
  status: number;
  body: string;
}

export interface GistHttpTransport {
  request(request: GistHttpRequest): Promise<GistHttpResponse>;
}

export function createFetchGistTransport(
  fetchImpl: typeof fetch = (input, init) => fetch(input, init),
): GistHttpTransport {
  return {
    async request(request) {
      const timeoutMs = request.timeoutMs ?? GIST_REQUEST_TIMEOUT_MS;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const response = await fetchImpl(request.url, {
          method: request.method,
          headers: request.headers,
          body: request.body,
          cache: "no-store",
          signal: controller.signal,
        });
        return { status: response.status, body: await response.text() };
      } catch (error) {
        if (error instanceof Error && error.name === "AbortError") {
          throw new Error("GitHub 请求超时");
        }
        throw error;
      } finally {
        clearTimeout(timer);
      }
    },
  };
}

export function createBridgeGistTransport(
  bridge: NativeBridge,
): GistHttpTransport {
  return {
    async request(request) {
      const timeoutMs = request.timeoutMs ?? GIST_REQUEST_TIMEOUT_MS;
      const bridgeTimeout = Math.max(timeoutMs + 1000, GIST_BRIDGE_TIMEOUT_MS);
      let timer: ReturnType<typeof setTimeout> | undefined;
      const timeout = new Promise<never>((_resolve, reject) => {
        timer = setTimeout(
          () => reject(new Error("GitHub 请求超时")),
          bridgeTimeout + 1000,
        );
      });
      let result: unknown;
      try {
        const payload: Record<string, unknown> = {
          url: request.url,
          method: request.method,
          headers: request.headers ?? {},
          timeout: bridgeTimeout,
        };
        if (request.body !== undefined) payload.body = request.body;
        result = await Promise.race([
          bridge.postMessage({ action: "http_request", payload }),
          timeout,
        ]);
      } finally {
        if (timer !== undefined) clearTimeout(timer);
      }
      if (typeof result !== "object" || result === null) {
        throw new Error("桥返回格式异常");
      }
      const record = result as { status?: unknown; body?: unknown };
      const status = Number(record.status);
      if (!Number.isFinite(status)) {
        throw new Error("桥返回格式异常");
      }
      if (typeof record.body !== "string") {
        throw new Error("桥返回格式异常");
      }
      return { status, body: record.body };
    },
  };
}
