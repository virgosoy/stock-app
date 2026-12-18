import { describe, expect, it } from "vitest";
import {
  McpError,
  McpHttpError,
  McpNoResponseError,
  McpRpcError,
} from "./mcp-client.mjs";
import {
  TencentMcpError,
  classifyTencentError,
  redactSecret,
  tencentError,
} from "./errors";

const TOKEN = "td-token-secret-123456";

describe("redactSecret", () => {
  it("replaces the literal token and Authorization-style values", () => {
    expect(redactSecret(`bad token ${TOKEN} here`, TOKEN)).toBe(
      "bad token *** here",
    );
    expect(redactSecret(`Authorization: ${TOKEN}`, TOKEN)).toBe(
      "Authorization: ***",
    );
    expect(redactSecret("Bearer abc.def-ghi", TOKEN)).toBe("Bearer ***");
  });
});

describe("classifyTencentError", () => {
  it("maps 401 to a distinct Chinese auth error and never leaks the token", () => {
    const error = new McpHttpError("HTTP 401", {
      status: 401,
      body: `{"error":"invalid_token","token":"${TOKEN}"}`,
    });
    const classified = classifyTencentError(error, TOKEN);
    expect(classified).toBeInstanceOf(TencentMcpError);
    expect(classified.kind).toBe("auth");
    expect(classified.message).toContain("401/400006");
    expect(classified.message).not.toContain(TOKEN);
  });

  it("maps JSON-RPC error 400006 to auth", () => {
    const error = new McpRpcError(
      { code: 400006, message: "token invalid" },
      { status: 200, body: "" },
    );
    const classified = classifyTencentError(error, TOKEN);
    expect(classified.kind).toBe("auth");
  });

  it("maps 400007 to a distinct super-member error", () => {
    const error = new McpRpcError(
      { code: 400007, message: "no super member" },
      { status: 200, body: "" },
    );
    const classified = classifyTencentError(error, TOKEN);
    expect(classified.kind).toBe("vip");
    expect(classified.message).toContain("400007");
    expect(classified.message).toContain("超级会员");
  });

  it("finds 400007 in an HTTP error body", () => {
    const error = new McpHttpError("HTTP 403", {
      status: 403,
      body: '{"code":400007,"message":"need super member"}',
    });
    expect(classifyTencentError(error, TOKEN).kind).toBe("vip");
  });

  it("maps timeouts to a distinct timeout error", () => {
    const classified = classifyTencentError(new McpError("请求超时", { kind: "timeout" }), TOKEN);
    expect(classified.kind).toBe("timeout");
    expect(classified.message).toContain("超时");
  });

  it("maps an unclosed SSE stream (no response) to a distinct error", () => {
    const error = new McpNoResponseError("tools/call", {
      status: 200,
      headers: { "content-type": "text/event-stream" },
      body: "data: {\"jsonrpc\":\"2.0\"}",
    });
    const classified = classifyTencentError(error, TOKEN);
    expect(classified.kind).toBe("sse");
    expect(classified.message).toContain("SSE");
  });

  it("keeps a desktop/CORS error distinguishable", () => {
    const desktop = tencentError("desktop");
    const classified = classifyTencentError(desktop, TOKEN);
    expect(classified.kind).toBe("desktop");
    expect(classified.message).toContain("CORS");
    expect(classified.message).toContain("壳内");
  });

  it("maps unknown protocol era to protocol error", () => {
    const error = new McpError("鉴权失败 HTTP 500", { kind: "era", status: 500 });
    const classified = classifyTencentError(error, TOKEN);
    expect(classified.kind).toBe("protocol");
  });

  it("redacts tokens from tool errors and network failures", () => {
    const plain = new Error(`connect failed for ${TOKEN}`);
    const classified = classifyTencentError(plain, TOKEN);
    expect(classified.kind).toBe("network");
    expect(classified.message).not.toContain(TOKEN);
    expect(classified.message).toContain("***");
  });

  it("maps a tool-not-found tool result to tools-missing", () => {
    const error = new McpError("未注册工具 smartsheet.list_tables", { kind: "tool" });
    const classified = classifyTencentError(error, TOKEN);
    expect(classified.kind).toBe("tools-missing");
  });

  it("produces a distinct missing-tools message", () => {
    const error = tencentError("tools-missing", "smartsheet.list_tables");
    expect(error.kind).toBe("tools-missing");
    expect(error.message).toContain("smartsheet.list_tables");
  });
});
