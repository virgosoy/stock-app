import type { AppStore } from "../store";
import type { QuoteSnapshot } from "../../domain/quotes";
import type { PollingStatus } from "../../quotes/poller";
import {
  QUOTE_SOURCE_LABELS,
  formatQuoteChange,
  formatQuoteChangePercent,
  formatQuotePriceValue,
  formatQuotePrice,
  quoteChangeTone,
} from "../../domain/quotes";
import { isQuoteSnapshotStale, normalizePolling } from "../../domain/polling";
import { el } from "./dom";
import { formatDateTime, formatTime } from "./time";

interface QuoteView {
  price: string;
  change: string;
  percent: string;
  tone: "up" | "down" | "";
}

function quoteView(store: AppStore, instrumentId: string): QuoteView {
  const instrument = store.getInstrument(instrumentId);
  const quote = store.getQuote(instrumentId);
  const decimals = instrument?.priceDecimals ?? 2;
  return {
    price: formatQuotePrice(quote, decimals),
    change: formatQuoteChange(quote?.changeMilli, decimals),
    percent: formatQuoteChangePercent(quote?.changePpm),
    tone: quoteChangeTone(quote?.changeMilli),
  };
}

function sourceLabel(store: AppStore, instrumentIds: string[]): string {
  if (store.quoteActiveSource) {
    return QUOTE_SOURCE_LABELS[store.quoteActiveSource] ?? store.quoteActiveSource;
  }
  for (const id of instrumentIds) {
    const quote = store.getQuote(id);
    if (quote) return QUOTE_SOURCE_LABELS[quote.source] ?? quote.source;
  }
  return "—";
}

function isStaleQuote(
  store: AppStore,
  quote: QuoteSnapshot | undefined,
): boolean {
  const { intervalMs } = normalizePolling(store.data.polling);
  return isQuoteSnapshotStale(quote, Date.now(), intervalMs);
}

function staleBadge(stale: boolean): HTMLElement | null {
  if (!stale) return null;
  return el(
    "span",
    { class: "stale-mark", title: "行情陈旧" },
    el("span", { class: "stale-dot" }),
    "陈旧",
  );
}

const STATUS_LABELS: Record<PollingStatus, string> = {
  checking: "等待行情",
  trading: "开市中",
  "maybe-closed": "可能休市",
  closed: "休市",
  paused: "轮询暂停",
};

function marketStatusBadge(store: AppStore): HTMLElement {
  const status = store.pollingStatus;
  let label = STATUS_LABELS[status];
  if (status === "paused" && !store.data.polling.enabled) {
    label = "轮询关闭";
  }
  return el(
    "span",
    { class: `market-status market-${status}` },
    el("span", { class: "market-dot" }),
    label,
  );
}

export function renderQuoteBar(
  store: AppStore,
  instrumentIds: string[],
): HTMLElement {
  const ids = [...new Set(instrumentIds)];
  const quoteAt = store.latestQuoteAt(ids);
  const button = el(
    "button",
    {
      class: "btn btn-small",
      type: "button",
      disabled: store.quoteLoading,
      onclick: () => void store.manualRefreshQuotes(ids),
    },
    store.quoteLoading ? "刷新中…" : "刷新",
  );
  const charsetNote = store.legacyCharsetUnsupported
    ? el(
        "span",
        {
          class: "badge badge-warn",
          title: "当前环境不支持 GBK/GB18030 解码，已自动只使用东方财富源",
        },
        "不支持 GBK/GB18030，仅用东财",
      )
    : null;
  return el(
    "div",
    { class: "quote-bar" },
    el(
      "div",
      { class: "quote-meta" },
      marketStatusBadge(store),
      el("span", { class: "badge" }, `源 ${sourceLabel(store, ids)}`),
      charsetNote,
      el(
        "span",
        { class: "muted small" },
        `数据时间 ${quoteAt ? formatTime(quoteAt) : "—"}`,
      ),
    ),
    button,
  );
}

export function renderQuoteLine(
  store: AppStore,
  instrumentId: string,
): HTMLElement {
  const view = quoteView(store, instrumentId);
  const quote = store.getQuote(instrumentId);
  return el(
    "div",
    { class: "quote-line" },
    el("span", { class: "muted small" }, "现价"),
    el("span", { class: `quote-price ${view.tone}` }, view.price),
    el("span", { class: `quote-change ${view.tone}` }, view.change),
    el("span", { class: `quote-change ${view.tone}` }, view.percent),
    staleBadge(isStaleQuote(store, quote)),
  );
}

export function renderQuoteCard(
  store: AppStore,
  instrumentId: string,
): HTMLElement {
  const instrument = store.getInstrument(instrumentId);
  const decimals = instrument?.priceDecimals ?? 2;
  const quote = store.getQuote(instrumentId);
  const view = quoteView(store, instrumentId);
  const source = quote
    ? QUOTE_SOURCE_LABELS[quote.source] ?? quote.source
    : "—";
  return el(
    "div",
    { class: "card quote-card" },
    el("div", { class: "muted small" }, "现价"),
    el(
      "div",
      { class: "quote-card-main" },
      el("div", { class: `quote-card-price ${view.tone}` }, view.price),
      staleBadge(isStaleQuote(store, quote)),
    ),
    el(
      "div",
      { class: "quote-card-change" },
      el("span", { class: "muted small" }, "涨跌 "),
      el("span", { class: view.tone }, view.change),
      el("span", { class: "muted small" }, " 涨跌幅 "),
      el("span", { class: view.tone }, view.percent),
    ),
    el(
      "div",
      { class: "kv-grid" },
      kv("今开", formatQuotePriceValue(quote?.openMilli, decimals)),
      kv("最高", formatQuotePriceValue(quote?.highMilli, decimals)),
      kv("最低", formatQuotePriceValue(quote?.lowMilli, decimals)),
      kv("昨收", formatQuotePriceValue(quote?.prevCloseMilli, decimals)),
      kv("数据时间", quote?.quoteAt ? formatDateTime(quote.quoteAt) : "—"),
      kv("来源", source),
    ),
  );
}

function kv(label: string, value: string): HTMLElement {
  return el(
    "div",
    { class: "kv" },
    el("div", { class: "kv-label" }, label),
    el("div", { class: "kv-value" }, value),
  );
}
