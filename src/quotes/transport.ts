import type { NativeBridge } from "../app/ui/bridge";
import {
  assertNoReplacementChars,
  CharsetUnsupportedError,
  decodeBytes,
  type QuoteEncoding,
} from "./encoding";

export const DEFAULT_REQUEST_TIMEOUT_MS = 4000;
export const BRIDGE_TIMEOUT_MS = 5000;

export interface QuoteHttpRequest {
  url: string;
  headers?: Record<string, string>;
  timeoutMs?: number;
}

export interface QuoteHttpResponse {
  status: number;
  body: string;
}

export interface QuoteHttpTransport {
  getText(
    request: QuoteHttpRequest,
    encoding: QuoteEncoding,
  ): Promise<QuoteHttpResponse>;
}

export function createFetchTransport(
  fetchImpl: typeof fetch = (input, init) => fetch(input, init),
  TextDecoderImpl?: typeof TextDecoder,
): QuoteHttpTransport {
  return {
    async getText(request, encoding) {
      const timeoutMs = request.timeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const response = await fetchImpl(request.url, {
          method: "GET",
          headers: request.headers,
          signal: controller.signal,
        });
        if (!response.ok) {
          throw new Error(`HTTP ${response.status}`);
        }
        if (encoding === "utf-8") {
          return { status: response.status, body: await response.text() };
        }
        const buffer = await response.arrayBuffer();
        return {
          status: response.status,
          body: decodeBytes(new Uint8Array(buffer), encoding, TextDecoderImpl),
        };
      } catch (error) {
        if (error instanceof Error && error.name === "AbortError") {
          throw new Error("行情请求超时");
        }
        throw error;
      } finally {
        clearTimeout(timer);
      }
    },
  };
}

export function createBridgeTransport(bridge: NativeBridge): QuoteHttpTransport {
  return {
    async getText(request, encoding) {
      const timeoutMs = request.timeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
      const bridgeTimeout = Math.max(timeoutMs + 1000, BRIDGE_TIMEOUT_MS);
      let timer: ReturnType<typeof setTimeout> | undefined;
      const timeout = new Promise<never>((_resolve, reject) => {
        timer = setTimeout(
          () => reject(new Error("行情请求超时")),
          bridgeTimeout + 1000,
        );
      });
      let result: unknown;
      try {
        result = await Promise.race([
          bridge.postMessage({
            action: "http_request",
            payload: {
              url: request.url,
              method: "GET",
              headers: request.headers ?? {},
              timeout: bridgeTimeout,
            },
          }),
          timeout,
        ]);
      } catch (error) {
        if (error instanceof CharsetUnsupportedError) throw error;
        const message =
          error instanceof Error && error.message
            ? error.message
            : String(error);
        // Only legacy-encoding requests can be degraded to eastmoney-only;
        // a UTF-8 decode failure on eastmoney is an ordinary source failure.
        if (encoding !== "utf-8" && isCharsetFailureMessage(message)) {
          throw new CharsetUnsupportedError(
            `当前环境无法解码 GBK/GB18030 行情：${message}`,
          );
        }
        throw error;
      } finally {
        if (timer !== undefined) clearTimeout(timer);
      }
      return parseBridgeResponse(result, encoding);
    },
  };
}

function parseBridgeResponse(
  result: unknown,
  encoding: QuoteEncoding,
): QuoteHttpResponse {
  if (typeof result !== "object" || result === null) {
    throw new Error("桥返回格式异常");
  }
  const record = result as { status?: unknown; body?: unknown };
  const status = Number(record.status);
  if (!Number.isFinite(status)) {
    throw new Error("桥返回格式异常");
  }
  if (status >= 400) {
    throw new Error(`HTTP ${status}`);
  }
  if (typeof record.body !== "string") {
    throw new Error("桥返回行情响应为空");
  }
  assertNoReplacementChars(record.body, encoding);
  return { status, body: record.body };
}

function isCharsetFailureMessage(message: string): boolean {
  if (
    /could not be decoded|unable to decode|decoding failed|invalid utf-?8/i.test(
      message,
    )
  ) {
    return true;
  }
  return /无法解码|解码失败|不支持的?字符集|编码不支持/.test(message);
}
