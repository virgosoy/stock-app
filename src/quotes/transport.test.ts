import { describe, expect, it, vi } from "vitest";
import type { NativeBridge } from "../app/ui/bridge";
import { CharsetUnsupportedError } from "./encoding";
import { createBridgeTransport, createFetchTransport } from "./transport";

const GBK_BYTES = new Uint8Array([
  0xb9, 0xf3, 0xd6, 0xdd, 0xc3, 0xa9, 0xcc, 0xa8,
]);

function response(body: string, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => body,
    arrayBuffer: async () => new TextEncoder().encode(body).buffer,
  } as unknown as Response;
}

describe("createFetchTransport", () => {
  it("fetches UTF-8 text", async () => {
    const fetchImpl = vi.fn(async () => response("{\"ok\":true}"));
    const transport = createFetchTransport(
      fetchImpl as unknown as typeof fetch,
    );
    const result = await transport.getText(
      { url: "https://example.test/utf8", timeoutMs: 100 },
      "utf-8",
    );
    expect(result).toEqual({ status: 200, body: "{\"ok\":true}" });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("decodes GBK response bytes with TextDecoder", async () => {
    const fetchImpl = vi.fn(async () => ({
      ok: true,
      status: 200,
      arrayBuffer: async () => GBK_BYTES.buffer.slice(0),
    }) as unknown as Response);
    const transport = createFetchTransport(
      fetchImpl as unknown as typeof fetch,
    );
    const result = await transport.getText(
      { url: "https://example.test/gbk", timeoutMs: 100 },
      "gbk",
    );
    expect(result.body).toBe("贵州茅台");
  });

  it("rejects non-OK HTTP responses", async () => {
    const fetchImpl = vi.fn(async () => response("nope", 500));
    const transport = createFetchTransport(
      fetchImpl as unknown as typeof fetch,
    );
    await expect(
      transport.getText({ url: "https://example.test/fail" }, "utf-8"),
    ).rejects.toThrow(/HTTP 500/);
  });
});

describe("createBridgeTransport", () => {
  it("calls the shell http_request bridge with headers and timeout", async () => {
    const postMessage = vi.fn(async () => ({
      status: 200,
      headers: {},
      body: "var ok = 1;",
    }));
    const bridge: NativeBridge = { postMessage };
    const transport = createBridgeTransport(bridge);
    const result = await transport.getText(
      {
        url: "https://hq.sinajs.cn/list=sh600519",
        headers: { Referer: "https://finance.sina.com.cn/" },
        timeoutMs: 4000,
      },
      "gb18030",
    );
    expect(result.body).toBe("var ok = 1;");
    expect(postMessage).toHaveBeenCalledWith({
      action: "http_request",
      payload: {
        url: "https://hq.sinajs.cn/list=sh600519",
        method: "GET",
        headers: { Referer: "https://finance.sina.com.cn/" },
        timeout: 5000,
      },
    });
  });

  it("rejects bridge HTTP errors and malformed responses", async () => {
    const failing: NativeBridge = {
      postMessage: async () => ({ status: 500, headers: {}, body: "" }),
    };
    await expect(
      createBridgeTransport(failing).getText(
        { url: "https://example.test" },
        "utf-8",
      ),
    ).rejects.toThrow(/HTTP 500/);

    const malformed: NativeBridge = {
      postMessage: async () => ({ status: 200 }),
    };
    await expect(
      createBridgeTransport(malformed).getText(
        { url: "https://example.test" },
        "utf-8",
      ),
    ).rejects.toThrow(/响应为空/);
  });

  it("treats legacy bridge decode failures as CharsetUnsupportedError", async () => {
    const oldShell: NativeBridge = {
      postMessage: async () => {
        throw new Error(
          "http_request failed: The response body could not be decoded as UTF-8.",
        );
      },
    };
    await expect(
      createBridgeTransport(oldShell).getText(
        { url: "https://qt.gtimg.cn/q=sh600519" },
        "gbk",
      ),
    ).rejects.toThrow(CharsetUnsupportedError);
  });

  it("does not treat a UTF-8 decode failure on eastmoney as legacy charset unsupported", async () => {
    const bridge: NativeBridge = {
      postMessage: async () => {
        throw new Error(
          "http_request failed: The response body could not be decoded as UTF-8.",
        );
      },
    };
    let caught: unknown;
    try {
      await createBridgeTransport(bridge).getText(
        { url: "https://push2.eastmoney.com/api/qt/ulist.np/get" },
        "utf-8",
      );
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(Error);
    expect(caught).not.toBeInstanceOf(CharsetUnsupportedError);
    expect((caught as Error).message).toMatch(/could not be decoded/);
  });

  it("rejects garbled legacy text as CharsetUnsupportedError", async () => {
    const garbled: NativeBridge = {
      postMessage: async () => ({
        status: 200,
        headers: {},
        body: "v_sh600519=\"�\"",
      }),
    };
    await expect(
      createBridgeTransport(garbled).getText(
        { url: "https://qt.gtimg.cn/q=sh600519" },
        "gbk",
      ),
    ).rejects.toThrow(CharsetUnsupportedError);
  });
});
