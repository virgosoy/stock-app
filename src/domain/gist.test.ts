import { describe, expect, it } from "vitest";
import { normalizeGistSettings } from "./gist";

describe("normalizeGistSettings", () => {
  it("falls back to disabled defaults for missing or malformed values", () => {
    expect(normalizeGistSettings(undefined)).toEqual({ enabled: false });
    expect(normalizeGistSettings(null)).toEqual({ enabled: false });
    expect(normalizeGistSettings("garbage")).toEqual({ enabled: false });
    expect(normalizeGistSettings([])).toEqual({ enabled: false });
  });

  it("trims token and gist id and drops blank strings", () => {
    expect(
      normalizeGistSettings({
        enabled: true,
        token: "  ghp_abc  ",
        gistId: "  gist-1 ",
      }),
    ).toEqual({ enabled: true, token: "ghp_abc", gistId: "gist-1" });
    expect(
      normalizeGistSettings({ enabled: false, token: "   ", gistId: "" }),
    ).toEqual({ enabled: false });
  });

  it("only accepts boolean true for enabled", () => {
    expect(normalizeGistSettings({ enabled: "yes", token: "t" })).toEqual({
      enabled: false,
      token: "t",
    });
  });
});
