export type QuoteEncoding = "utf-8" | "gbk" | "gb18030";

export class CharsetUnsupportedError extends Error {
  constructor(message = "当前环境不支持 GBK/GB18030 解码") {
    super(message);
    this.name = "CharsetUnsupportedError";
  }
}

export interface LegacyCharsetSupport {
  gbk: boolean;
  gb18030: boolean;
}

const GBK_PROBE_BYTES = new Uint8Array([
  0xb9, 0xf3, 0xd6, 0xdd, 0xc3, 0xa9, 0xcc, 0xa8,
]);

function defaultTextDecoder(): typeof TextDecoder | null {
  return typeof TextDecoder === "function" ? TextDecoder : null;
}

export function detectLegacyCharsetSupport(
  TextDecoderImpl: typeof TextDecoder | null = defaultTextDecoder(),
): LegacyCharsetSupport {
  const canDecode = (label: string): boolean => {
    if (!TextDecoderImpl) return false;
    try {
      const decoded = new TextDecoderImpl(label).decode(GBK_PROBE_BYTES);
      return decoded === "贵州茅台";
    } catch {
      return false;
    }
  };
  return { gbk: canDecode("gbk"), gb18030: canDecode("gb18030") };
}

export function decodeBytes(
  bytes: Uint8Array,
  encoding: QuoteEncoding,
  TextDecoderImpl: typeof TextDecoder | null = defaultTextDecoder(),
): string {
  if (!TextDecoderImpl) {
    if (encoding === "utf-8") {
      throw new Error("当前环境不支持文本解码");
    }
    throw new CharsetUnsupportedError();
  }
  let text: string;
  try {
    text = new TextDecoderImpl(encoding).decode(bytes);
  } catch {
    if (encoding === "utf-8") {
      throw new Error("UTF-8 解码失败");
    }
    throw new CharsetUnsupportedError();
  }
  assertNoReplacementChars(text, encoding);
  return text;
}

export function assertNoReplacementChars(
  text: string,
  encoding: QuoteEncoding,
): void {
  if (encoding !== "utf-8" && text.includes("�")) {
    throw new CharsetUnsupportedError(
      `当前环境无法正确解码 ${encoding.toUpperCase()} 行情`,
    );
  }
}
