import { describe, expect, it, vi } from "vitest";
import type { NativeBridge } from "../app/ui/bridge";
import {
  createBridgeGistTransport,
  createFetchGistTransport,
} from "./transport";

function response(body: string, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => body,
  } as unknown as Response;
}

describe("createFetchGistTransport", () => {
  it("sends method, headers and body and returns status with body", async () => {
    const fetchImpl = vi.fn(async () => response('{"id":"abc"}', 201));
    const transport = createFetchGistTransport(
      fetchImpl as unknown as typeof fetch,
    );
    const result = await transport.request({
      method: "POST",
      url: "https://api.github.com/gists",
      headers: {
        Authorization: "Bearer secret-token",
        "Content-Type": "application/json",
      },
      body: '{"public":false}',
      timeoutMs: 100,
    });
    expect(result).toEqual({ status: 201, body: '{"id":"abc"}' });
    expect(fetchImpl).toHaveBeenCalledWith(
      "https://api.github.com/gists",
      expect.objectContaining({
        method: "POST",
        headers: {
          Authorization: "Bearer secret-token",
          "Content-Type": "application/json",
        },
        body: '{"public":false}',
      }),
    );
  });

  it("returns error status and body instead of throwing", async () => {
    const fetchImpl = vi.fn(async () => response('{"message":"Bad credentials"}', 401));
    const transport = createFetchGistTransport(
      fetchImpl as unknown as typeof fetch,
    );
    await expect(
      transport.request({
        method: "GET",
        url: "https://api.github.com/gists/abc",
      }),
    ).resolves.toEqual({ status: 401, body: '{"message":"Bad credentials"}' });
  });

  it("reports timeouts with a Chinese message", async () => {
    const fetchImpl = vi.fn(
      (_input: unknown, init?: { signal?: AbortSignal }) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            const error = new Error("aborted");
            error.name = "AbortError";
            reject(error);
          });
        }),
    );
    const transport = createFetchGistTransport(
      fetchImpl as unknown as typeof fetch,
    );
    await expect(
      transport.request({
        method: "GET",
        url: "https://api.github.com/gists/abc",
        timeoutMs: 5,
      }),
    ).rejects.toThrow("GitHub 请求超时");
  });
});

describe("createBridgeGistTransport", () => {
  it("calls the shell http_request bridge with method, headers and body", async () => {
    const postMessage = vi.fn(async () => ({
      status: 200,
      headers: {},
      body: '{"id":"abc"}',
    }));
    const bridge: NativeBridge = { postMessage };
    const transport = createBridgeGistTransport(bridge);
    const result = await transport.request({
      method: "PATCH",
      url: "https://api.github.com/gists/abc",
      headers: { Authorization: "Bearer secret-token" },
      body: '{"files":{}}',
      timeoutMs: 4000,
    });
    expect(result).toEqual({ status: 200, body: '{"id":"abc"}' });
    expect(postMessage).toHaveBeenCalledWith({
      action: "http_request",
      payload: {
        url: "https://api.github.com/gists/abc",
        method: "PATCH",
        headers: { Authorization: "Bearer secret-token" },
        body: '{"files":{}}',
        timeout: 16000,
      },
    });
  });

  it("returns non-2xx status to the caller", async () => {
    const bridge: NativeBridge = {
      postMessage: async () => ({
        status: 403,
        headers: {},
        body: '{"message":"Forbidden"}',
      }),
    };
    await expect(
      createBridgeGistTransport(bridge).request({
        method: "GET",
        url: "https://api.github.com/gists/abc",
      }),
    ).resolves.toEqual({ status: 403, body: '{"message":"Forbidden"}' });
  });

  it("rejects malformed bridge responses", async () => {
    const malformed: NativeBridge = {
      postMessage: async () => ({ status: 200 }),
    };
    await expect(
      createBridgeGistTransport(malformed).request({
        method: "GET",
        url: "https://api.github.com/gists/abc",
      }),
    ).rejects.toThrow("桥返回格式异常");

    const badStatus: NativeBridge = {
      postMessage: async () => ({ status: "x", body: "" }),
    };
    await expect(
      createBridgeGistTransport(badStatus).request({
        method: "GET",
        url: "https://api.github.com/gists/abc",
      }),
    ).rejects.toThrow("桥返回格式异常");
  });
});
