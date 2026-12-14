import type { AppStore } from "../store";
import type { QuoteSource } from "../../domain/quotes";
import {
  formatQuoteChange,
  formatQuoteChangePercent,
  formatQuotePrice,
  quoteChangeTone,
} from "../../domain/quotes";
import { el } from "./dom";
import { formatDateTime, formatTime } from "./time";

const SOURCE_LABELS: Record<QuoteSource, string> = {
  eastmoney: "东方财富",
  tencent: "腾讯",
  sina: "新浪",
};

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
  for (const id of instrumentIds) {
    const quote = store.getQuote(id);
    if (quote) return SOURCE_LABELS[quote.source] ?? quote.source;
  }
  return "—";
}

function latestQuoteAt(store: AppStore, instrumentIds: string[]): number | null {
  let latest: number | null = null;
  for (const id of instrumentIds) {
    const quoteAt = store.getQuote(id)?.quoteAt;
    if (quoteAt && (latest === null || quoteAt > latest)) latest = quoteAt;
  }
  return latest;
}

function staleBadge(stale: boolean | undefined): HTMLElement | null {
  if (!stale) return null;
  return el(
    "span",
    { class: "stale-mark", title: "行情陈旧" },
    el("span", { class: "stale-dot" }),
    "陈旧",
  );
}

export function renderQuoteBar(
  store: AppStore,
  instrumentIds: string[],
): HTMLElement {
  const ids = [...new Set(instrumentIds)];
  const quoteAt = latestQuoteAt(store, ids);
  const button = el(
    "button",
    {
      class: "btn btn-small",
      type: "button",
      disabled: store.quoteLoading,
      onclick: () => void store.refreshQuotes(ids),
    },
    store.quoteLoading ? "刷新中…" : "刷新",
  );
  return el(
    "div",
    { class: "quote-bar" },
    el(
      "div",
      { class: "quote-meta" },
      el("span", { class: "badge" }, `源 ${sourceLabel(store, ids)}`),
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
    staleBadge(quote?.stale),
  );
}

export function renderQuoteCard(
  store: AppStore,
  instrumentId: string,
): HTMLElement {
  const quote = store.getQuote(instrumentId);
  const view = quoteView(store, instrumentId);
  const source = quote ? SOURCE_LABELS[quote.source] ?? quote.source : "—";
  return el(
    "div",
    { class: "card quote-card" },
    el(
      "div",
      { class: "quote-card-main" },
      el("div", { class: `quote-card-price ${view.tone}` }, view.price),
      el(
        "div",
        { class: "quote-card-change" },
        el("span", { class: view.tone }, view.change),
        " ",
        el("span", { class: view.tone }, view.percent),
      ),
      staleBadge(quote?.stale),
    ),
    el(
      "div",
      { class: "kv-grid" },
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
