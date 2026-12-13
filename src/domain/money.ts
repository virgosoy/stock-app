const MILLI_PER_YUAN = 1000;

export function roundDiv(numerator: number, denominator: number): number {
  if (!Number.isInteger(numerator) || !Number.isInteger(denominator)) {
    throw new Error("roundDiv 需要整数");
  }
  if (denominator === 0) return 0;
  const sign = Math.sign(numerator) * Math.sign(denominator) || 1;
  const a = Math.abs(numerator);
  const b = Math.abs(denominator);
  const q = Math.floor((a * 2 + b) / (b * 2));
  return sign * q;
}

export function parseDecimalToMilli(
  input: string | number,
  maxDecimals: number,
  label = "金额",
): number {
  const text = typeof input === "number" ? numberToPlainString(input) : input.trim();
  if (!/^\d+(\.\d+)?$/.test(text)) {
    throw new Error(`${label}格式不正确`);
  }
  const [whole, frac = ""] = text.split(".");
  if (frac.length > maxDecimals) {
    throw new Error(`${label}最多 ${maxDecimals} 位小数`);
  }
  const frac3 = (frac + "000").slice(0, 3);
  const milli = Number(whole) * MILLI_PER_YUAN + Number(frac3);
  if (!Number.isSafeInteger(milli)) {
    throw new Error(`${label}超出范围`);
  }
  return milli;
}

function numberToPlainString(value: number): string {
  if (!Number.isFinite(value)) throw new Error("金额不是有效数字");
  if (Number.isInteger(value)) return String(value);
  const text = String(value);
  if (text.includes("e") || text.includes("E")) {
    throw new Error("不支持科学计数法，请使用字符串表示金额");
  }
  return text;
}

export function formatMilli(milli: number, decimals: 2 | 3 = 2): string {
  if (!Number.isInteger(milli)) throw new Error("金额必须是整数 milli");
  const sign = milli < 0 ? "-" : "";
  let abs = Math.abs(milli);
  if (decimals === 2) {
    abs = Math.floor((abs + 5) / 10) * 10;
  }
  const whole = Math.floor(abs / MILLI_PER_YUAN);
  const frac = String(abs % MILLI_PER_YUAN)
    .padStart(3, "0")
    .slice(0, decimals);
  return `${sign}${whole}.${frac}`;
}

export function formatYuan2(milli: number): string {
  return formatMilli(milli, 2);
}

export function formatUnitCost(costMilli: number, quantity: number): string {
  if (quantity <= 0) return "—";
  return formatMilli(roundDiv(costMilli, quantity), 3);
}

export function formatRatePercent(ppm: number): string {
  if (!Number.isInteger(ppm)) throw new Error("费率必须是整数 ppm");
  return `${trimZeros(formatRational(ppm, 10_000, 4))}%`;
}

function formatRational(numerator: number, denominator: number, decimals: number): string {
  const sign = numerator < 0 ? "-" : "";
  const scale = 10 ** decimals;
  const rounded = roundDiv(Math.abs(numerator) * scale, denominator);
  const text = String(rounded).padStart(decimals + 1, "0");
  const whole = text.slice(0, text.length - decimals);
  const frac = text.slice(text.length - decimals);
  return `${sign}${whole}.${frac}`;
}

function trimZeros(text: string): string {
  if (!text.includes(".")) return text;
  return text.replace(/\.?0+$/, "");
}

/** 接受 "0.025%"（百分比）或 "0.00025"（小数）；也兼容整数 ppm 字符串。 */
export function parseRateToPpm(input: string | number): number {
  if (typeof input === "number") {
    if (!Number.isFinite(input) || input < 0) throw new Error("费率格式不正确");
    return input < 1 ? Math.round(input * 1_000_000) : Math.round(input * 10_000);
  }
  const text = input.trim();
  if (!text) throw new Error("费率不能为空");
  if (/^\d+ppm$/i.test(text)) {
    return Number(text.slice(0, -3));
  }
  const percent = text.endsWith("%");
  const body = percent ? text.slice(0, -1) : text;
  if (!/^\d+(\.\d+)?$/.test(body)) throw new Error("费率格式不正确");
  const [whole, frac = ""] = body.split(".");
  const numerator = Number(whole + frac);
  const fractionDigits = frac.length;
  if (percent) {
    return roundDiv(numerator * 10_000, 10 ** fractionDigits);
  }
  // 无 %：小于 1 视为小数（0.00025 = 250 ppm），否则视为百分比（0.025 = 250 ppm）
  const value = Number(body);
  return value < 1
    ? roundDiv(numerator * 1_000_000, 10 ** fractionDigits)
    : roundDiv(numerator * 10_000, 10 ** fractionDigits);
}

export function parseYuan2ToMilli(input: string | number, label = "金额"): number {
  return parseDecimalToMilli(input, 2, label);
}

/** 表单输入：没有 % 也按百分比解释（0.025 -> 0.025%）。 */
export function parsePercentInput(input: string): number {
  const text = input.trim();
  if (!text) throw new Error("费率不能为空");
  return text.endsWith("%") ? parseRateToPpm(text) : parseRateToPpm(`${text}%`);
}

export function parsePriceToMilli(
  input: string | number,
  priceDecimals: 2 | 3,
  label = "价格",
): number {
  return parseDecimalToMilli(input, priceDecimals, label);
}

export function formatPrice(milli: number, priceDecimals: 2 | 3): string {
  return formatMilli(milli, priceDecimals);
}

export { MILLI_PER_YUAN };
