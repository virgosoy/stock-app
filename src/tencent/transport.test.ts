import { describe, expect, it, vi } from "vitest";
import type { NativeBridge } from "../app/ui/bridge";
import {
  createBridgeMcpTransport,
  createDefaultMcpTransport,
} from "./transport";
import { TencentMcpError } from "./errors";

describe("createDefaultMcpTransport", () => {
  it("reports a distinct desktop/CORS error when no bridge exists", async () => {
    const transport = createDefaultMcpTransport(null);
    await expect(
      transport({
        method: "POST",
        url: "https://docs.qq.com/openapi/mcp",
        headers: {},
        body: "{}",
        timeout: 1000,
      }),
    ).rejects.toMatchObject({ kind: "desktop" });
  });

  it("uses the bridge when available", async () => {
    const postMessage = vi.fn(async () => ({
      status: 200,
      headers: { "mcp-session-id": "s-1" },
      body: "{}",
    }));
    const bridge: NativeBridge = { postMessage };
    const transport = createDefaultMcpTransport(bridge);
    const response = await transport({
      method: "POST",
      url: "https://docs.qq.com/openapi/mcp",
      headers: { Authorization: "secret" },
      body: '{"jsonrpc":"2.0"}',
      timeout: 12000,
    });
    expect(response).toEqual({
      status: 200,
      headers: { "mcp-session-id": "s-1" },
      body: "{}",
    });
    expect(postMessage).toHaveBeenCalledWith({
      action: "http_request",
      payload: {
        method: "POST",
        url: "https://docs.qq.com/openapi/mcp",
        headers: { Authorization: "secret" },
        body: '{"jsonrpc":"2.0"}',
        timeout: 13000,
      },
    });
  });
});

describe("createBridgeMcpTransport", () => {
  it("normalizes array-style bridge headers", async () => {
    const transport = createBridgeMcpTransport({
      postMessage: async () => ({
        status: 200,
        headers: [
          { name: "Content-Type", value: "application/json" },
          { name: "Mcp-Session-Id", value: "s-2" },
        ],
        body: "ok",
      }),
    });
    const response = await transport({
      method: "POST",
      url: "https://docs.qq.com/openapi/mcp",
      headers: {},
      body: "",
      timeout: 5000,
    });
    expect(response.headers).toEqual({
      "Content-Type": "application/json",
      "Mcp-Session-Id": "s-2",
    });
  });

  it("maps bridge timeouts to a Chinese timeout error without leaking secrets", async () => {
    const transport = createBridgeMcpTransport({
      postMessage: async () => {
        throw new Error("request timed out with secret-token-xyz");
      },
    });
    const promise = transport({
      method: "POST",
      url: "https://docs.qq.com/openapi/mcp",
      headers: { Authorization: "secret-token-xyz" },
      body: "",
      timeout: 5000,
    });
    await expect(promise).rejects.toMatchObject({ kind: "timeout" });
    await expect(promise).rejects.toBeInstanceOf(TencentMcpError);
    await expect(promise).rejects.toThrow(/超时/);
    await expect(promise).rejects.not.toThrow(/secret-token-xyz/);
  });

  it("rejects malformed bridge results with a Chinese format error", async () => {
    const transport = createBridgeMcpTransport({
      postMessage: async () => ({ status: "nope", body: 123 }),
    });
    await expect(
      transport({
        method: "POST",
        url: "https://docs.qq.com/openapi/mcp",
        headers: {},
        body: "",
        timeout: 5000,
      }),
    ).rejects.toMatchObject({ kind: "invalid-response" });
  });
});
