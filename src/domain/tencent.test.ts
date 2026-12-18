import { describe, expect, it } from "vitest";
import {
  TENCENT_MCP_ENDPOINT,
  TENCENT_SETTINGS_KEY,
  normalizeTencentSettings,
} from "./tencent";

describe("normalizeTencentSettings", () => {
  it("falls back to defaults for non-object input", () => {
    expect(normalizeTencentSettings(null)).toEqual({ enabled: false });
    expect(normalizeTencentSettings("oops")).toEqual({ enabled: false });
    expect(normalizeTencentSettings([1, 2])).toEqual({ enabled: false });
  });

  it("keeps trimmed non-empty configuration fields and drops whitespace", () => {
    expect(
      normalizeTencentSettings({
        enabled: true,
        token: "  token-abc  ",
        fileId: "file-1",
        tradesSheetId: "s1",
        openingsSheetId: "  ",
        metaSheetId: "s3",
      }),
    ).toEqual({
      enabled: true,
      token: "token-abc",
      fileId: "file-1",
      tradesSheetId: "s1",
      metaSheetId: "s3",
    });
  });

  it("forces enabled false when not strictly true", () => {
    expect(normalizeTencentSettings({ enabled: "yes", token: "t" })).toEqual({
      enabled: false,
      token: "t",
    });
  });

  it("exposes the fixed endpoint and storage key", () => {
    expect(TENCENT_MCP_ENDPOINT).toBe("https://docs.qq.com/openapi/mcp");
    expect(TENCENT_SETTINGS_KEY).toBe("tencent");
  });
});
