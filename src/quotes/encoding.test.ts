import { describe, expect, it } from "vitest";
import {
  CharsetUnsupportedError,
  decodeBytes,
  detectLegacyCharsetSupport,
} from "./encoding";

const GUIZHOU_MAOTAI_GBK = new Uint8Array([
  0xb9, 0xf3, 0xd6, 0xdd, 0xc3, 0xa9, 0xcc, 0xa8,
]);

describe("legacy charset support", () => {
  it("detects GBK and GB18030 when TextDecoder supports them", () => {
    expect(detectLegacyCharsetSupport()).toEqual({ gbk: true, gb18030: true });
  });

  it("reports unsupported when TextDecoder rejects the label", () => {
    class BrokenDecoder {
      constructor(label: string) {
        if (label !== "utf-8") throw new RangeError("unsupported");
      }
      decode(): string {
        return "";
      }
    }
    expect(
      detectLegacyCharsetSupport(
        BrokenDecoder as unknown as typeof TextDecoder,
      ),
    ).toEqual({ gbk: false, gb18030: false });
  });
});

describe("decodeBytes", () => {
  it("decodes GBK bytes to Chinese names", () => {
    expect(decodeBytes(GUIZHOU_MAOTAI_GBK, "gbk")).toBe("贵州茅台");
    expect(decodeBytes(GUIZHOU_MAOTAI_GBK, "gb18030")).toBe("贵州茅台");
  });

  it("throws CharsetUnsupportedError when legacy bytes cannot decode cleanly", () => {
    expect(() => decodeBytes(new Uint8Array([0x81]), "gbk")).toThrow(
      CharsetUnsupportedError,
    );
  });

  it("throws CharsetUnsupportedError when no TextDecoder is available", () => {
    expect(() =>
      decodeBytes(GUIZHOU_MAOTAI_GBK, "gb18030", null),
    ).toThrow(CharsetUnsupportedError);
  });
});
