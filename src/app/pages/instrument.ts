import type { AppStore } from "../store";
import { el } from "../ui/dom";
import { formatUnitCost, formatYuan2 } from "../../domain/money";
import { isTradeable } from "../../domain/instruments";
import { valuePosition } from "../../domain/portfolio";
import { navigate } from "../router";
import { renderTradeRow } from "../ui/trade-row";
import { formatDateTime } from "../ui/time";
import { kindLabel, signTone, signedYuan } from "../ui/format";
import { renderQuoteBar, renderQuoteCard } from "../ui/quote";

export function renderInstrument(store: AppStore, instrumentId: string): HTMLElement {
  const page = el("section", { class: "page" });
  const instrument = store.getInstrument(instrumentId);
  if (!instrument) {
    page.append(
      el(
        "div",
        { class: "card" },
        el("h2", { class: "section-title" }, instrumentId),
        el("p", { class: "muted" }, "代码表中没有这个标的。"),
        el(
          "button",
          {
            class: "btn",
            type: "button",
            onclick: () => navigate("#/positions"),
          },
          "返回持仓",
        ),
      ),
    );
    return page;
  }

  const tradeable = isTradeable(instrument.kind);
  const position = store.getPositionFor(instrument.id);
  const opening = store.getOpeningFor(instrument.id);
  const trades = store.getTradesFor(instrument.id);

  page.append(
    el(
      "div",
      { class: "instrument-head" },
      el("div", { class: "instrument-name" }, instrument.name),
      el(
        "div",
        { class: "instrument-meta" },
        `${instrument.market.toUpperCase()} ${instrument.code} · ${kindLabel(
          instrument.kind,
        )} · ${instrument.priceDecimals} 位小数`,
      ),
      el(
        "div",
        { class: "instrument-actions" },
        el(
          "button",
          {
            class: "btn btn-small",
            type: "button",
            onclick: async () => {
              await store.toggleWatchlist(instrument.id);
            },
          },
          store.isInWatchlist(instrument.id) ? "移出自选" : "加入自选",
        ),
      ),
    ),
  );

  page.append(renderQuoteBar(store, [instrument.id]));
  page.append(renderQuoteCard(store, instrument.id));

  if (!tradeable) {
    page.append(
      el(
        "div",
        { class: "banner banner-info" },
        "指数只用于行情与自选，不能记录交易或设置期初持仓。",
      ),
    );
  }

  if (tradeable && position) {
    const valuation = valuePosition(
      position,
      store.getQuote(instrument.id),
    );
    page.append(
      el(
        "div",
        { class: "card" },
        el("h2", { class: "section-title" }, "持仓"),
        el(
          "div",
          { class: "kv-grid" },
          kv("数量", String(position.quantity)),
          kv("成本总额", `¥${formatYuan2(position.costMilli)}`),
          kv("单位成本", formatUnitCost(position.costMilli, position.quantity)),
          kv(
            "市值",
            valuation.marketValueMilli === null
              ? "—"
              : `¥${formatYuan2(valuation.marketValueMilli)}`,
          ),
          kv(
            "浮动盈亏",
            valuation.floatingPnlMilli === null
              ? "—"
              : signedYuan(valuation.floatingPnlMilli),
            signTone(valuation.floatingPnlMilli),
          ),
          kv(
            "已实现盈亏",
            signedYuan(position.realizedMilli),
            signTone(position.realizedMilli),
          ),
        ),
        position.quantity < 0
          ? el("p", { class: "warn-text" }, "持仓为负，请检查交易。")
          : null,
      ),
    );
  }

  if (tradeable) {
    page.append(
      el(
        "div",
        { class: "action-row" },
        el(
          "button",
          {
            class: "btn btn-buy",
            type: "button",
            onclick: () => navigate(`#/trade/new?instrument=${instrument.id}&side=buy`),
          },
          "买入",
        ),
        el(
          "button",
          {
            class: "btn btn-sell",
            type: "button",
            onclick: () => navigate(`#/trade/new?instrument=${instrument.id}&side=sell`),
          },
          "卖出",
        ),
        el(
          "button",
          {
            class: "btn",
            type: "button",
            onclick: () => navigate(`#/opening/${instrument.id}`),
          },
          opening ? "编辑期初持仓" : "设置期初持仓",
        ),
      ),
    );
  }

  if (tradeable && opening) {
    page.append(
      el(
        "div",
        { class: "card" },
        el("h2", { class: "section-title" }, "期初持仓"),
        el(
          "div",
          { class: "kv-grid" },
          kv("生效时间", formatDateTime(opening.effectiveAt)),
          kv("数量", String(opening.quantity)),
          kv("总成本", `¥${formatYuan2(opening.costMilli)}`),
          kv("单位成本", formatUnitCost(opening.costMilli, opening.quantity)),
        ),
        el(
          "button",
          {
            class: "btn btn-small",
            type: "button",
            onclick: () => navigate(`#/opening/${instrument.id}`),
          },
          "编辑",
        ),
      ),
    );
  }

  if (tradeable) {
    page.append(el("h2", { class: "section-title" }, "交易记录"));
    if (trades.length === 0) {
      page.append(el("p", { class: "muted" }, "还没有交易。"));
    } else {
      const list = el("div", { class: "card list" });
      for (const trade of trades) {
        list.append(
          renderTradeRow(store, trade, () => navigate(`#/trade/${trade.id}`)),
        );
      }
      page.append(list);
    }
  }

  return page;
}

function kv(label: string, value: string, tone = ""): HTMLElement {
  return el(
    "div",
    { class: "kv" },
    el("div", { class: "kv-label" }, label),
    el("div", { class: `kv-value ${tone}` }, value),
  );
}
