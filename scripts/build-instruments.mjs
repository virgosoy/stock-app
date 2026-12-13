// 生成静态代码表
//
// 数据源（2026-12-13 验证）：
// - 新浪 Market Center：hs_a（沪深 A 股）、etf_hq_fund（ETF）
// - guidebee/china-stock-data：补充新浪遗漏的停牌/长期停牌 A 股
// - 固定指数清单
//
// 运行：npm run build:instruments
// 产物：public/data/instruments.json（提交到仓库；CI 不依赖网络）
//
// 范围：沪深股票（沪 60/68、深 00/30）+ ETF + 7 个指数。
// 排除：北交所、可转债、LOF、REITs（ETF 节点本身不含 LOF/REIT）。

import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { pinyin } from "pinyin-pro";

const OUT = path.resolve("public/data/instruments.json");
const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36";
const SINA_BASE =
  "https://vip.stock.finance.sina.com.cn/quotes_service/api/json_v2.php/Market_Center";
const GUIDEBEE =
  "https://raw.githubusercontent.com/guidebee/china-stock-data/main/data/company/companies.json";

const INDICES = [
  ["sh", "000001", "上证指数"],
  ["sz", "399001", "深证成指"],
  ["sz", "399006", "创业板指"],
  ["sh", "000300", "沪深300"],
  ["sh", "000016", "上证50"],
  ["sh", "000688", "科创50"],
  ["sz", "399905", "中证500"],
];

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchJson(url, tries = 4, headers = {}) {
  let lastError;
  for (let attempt = 1; attempt <= tries; attempt += 1) {
    try {
      const response = await fetch(url, {
        headers: { "User-Agent": UA, Accept: "application/json,*/*", ...headers },
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const text = await response.text();
      if (!text.trim()) throw new Error("空响应");
      return JSON.parse(text);
    } catch (error) {
      lastError = error;
      console.warn(`  第 ${attempt} 次失败：${error.message}`);
      await sleep(800 * attempt);
    }
  }
  throw lastError;
}

async function fetchSinaCount(node) {
  try {
    return Number(await fetchJson(`${SINA_BASE}.getHQNodeStockCount?node=${node}`)) || 0;
  } catch {
    return 0;
  }
}

async function fetchSinaNode(node, label) {
  const expected = await fetchSinaCount(node);
  const rows = [];
  for (let page = 1; page <= 80; page += 1) {
    const url =
      `${SINA_BASE}.getHQNodeData?page=${page}&num=100&sort=symbol&asc=1` +
      `&node=${node}&symbol=&_s_r_a=page`;
    const data = await fetchJson(url);
    if (!Array.isArray(data) || data.length === 0) break;
    rows.push(...data);
    console.log(`  ${label}: 第 ${page} 页，累计 ${rows.length}/${expected || "?"}`);
    if (data.length < 100) break;
    await sleep(120);
  }
  return rows;
}

function toPinyin(name) {
  const syllables = pinyin(name, { toneType: "none", type: "array" });
  const full = syllables.join("").toLowerCase();
  const initials = syllables
    .map((part) => part.charAt(0))
    .join("")
    .toLowerCase();
  return { pinyin: full, pinyinInitials: initials };
}

function includeStock(market, code) {
  return market === 1
    ? code.startsWith("60") || code.startsWith("68")
    : code.startsWith("00") || code.startsWith("30");
}

function buildInstrument(market, code, kind, name) {
  const prefix = market === 1 ? "sh" : "sz";
  const { pinyin: py, pinyinInitials } = toPinyin(name);
  return {
    id: `${prefix}${code}`,
    market: prefix,
    code,
    kind,
    name,
    pinyin: py,
    pinyinInitials,
    secid: `${market === 1 ? 1 : 0}.${code}`,
    priceDecimals: kind === "etf" ? 3 : 2,
  };
}

function marketFromSymbol(symbol) {
  if (symbol.startsWith("sh")) return 1;
  if (symbol.startsWith("sz")) return 0;
  return -1;
}

async function main() {
  console.log("拉取新浪 hs_a（沪深 A 股）…");
  const stockRows = await fetchSinaNode("hs_a", "股票");
  console.log("拉取新浪 etf_hq_fund（ETF）…");
  const etfRows = await fetchSinaNode("etf_hq_fund", "ETF");

  const map = new Map();
  let sinaStocks = 0;
  for (const row of stockRows) {
    const symbol = String(row.symbol ?? "");
    const market = marketFromSymbol(symbol);
    const code = String(row.code ?? "");
    const name = String(row.name ?? "").trim();
    if (market < 0 || !name || !/^\d{6}$/.test(code)) continue;
    if (!includeStock(market, code)) continue;
    const instrument = buildInstrument(market, code, "stock", name);
    map.set(instrument.id, instrument);
    sinaStocks += 1;
  }
  console.log(`  新浪沪深股票：${sinaStocks} 只`);

  // 新浪会漏掉部分停牌/长期停牌股票；用 guidebee 数据集补齐名称。
  try {
    console.log("拉取 guidebee 补充停牌股票…");
    const companies = await fetchJson(GUIDEBEE);
    let added = 0;
    if (Array.isArray(companies)) {
      for (const row of companies) {
        const type = String(row.stock_type ?? "");
        if (!["sh_a", "sz_a", "kcb"].includes(type)) continue;
        const symbol = String(row.symbol ?? "");
        const market = marketFromSymbol(symbol);
        const code = String(row.code ?? "");
        const name = String(row.name ?? "").trim();
        if (market < 0 || !name || !/^\d{6}$/.test(code)) continue;
        if (!includeStock(market, code)) continue;
        const instrument = buildInstrument(market, code, "stock", name);
        if (!map.has(instrument.id)) {
          map.set(instrument.id, instrument);
          added += 1;
        }
      }
    }
    console.log(`  补充 ${added} 只`);
  } catch (error) {
    console.warn(`  guidebee 补充失败（不影响主流程）：${error.message}`);
  }

  let etfCount = 0;
  for (const row of etfRows) {
    const symbol = String(row.symbol ?? "");
    const market = marketFromSymbol(symbol);
    const code = String(row.code ?? "");
    const name = String(row.name ?? "").trim();
    if (market < 0 || !name || !/^\d{6}$/.test(code)) continue;
    const instrument = buildInstrument(market, code, "etf", name);
    map.set(instrument.id, instrument);
    etfCount += 1;
  }
  console.log(`  新浪 ETF：${etfCount} 只`);

  for (const [marketPrefix, code, name] of INDICES) {
    const market = marketPrefix === "sh" ? 1 : 0;
    const instrument = buildInstrument(market, code, "index", name);
    map.set(instrument.id, instrument);
  }

  const instruments = [...map.values()].sort((a, b) =>
    a.id.localeCompare(b.id),
  );
  if (instruments.length < 5000) {
    throw new Error(`代码表数量异常：${instruments.length}，拒绝写入`);
  }

  const payload = {
    source: "sina+guidebee",
    generatedAt: new Date().toISOString(),
    count: instruments.length,
    instruments,
  };
  await mkdir(path.dirname(OUT), { recursive: true });
  await writeFile(OUT, `${JSON.stringify(payload)}\n`, "utf8");
  console.log(`写入 ${OUT}：${instruments.length} 条`);
}

main().catch((error) => {
  console.error(`生成失败：${error.message}`);
  console.error("现有 instruments.json 未改动。稍后重试，或换用备用数据源。");
  process.exitCode = 1;
});
