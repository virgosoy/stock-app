import type { AppStore } from "../store";
import type { Trade } from "../../domain/types";
import { computeFees } from "../../domain/fees";
import { formatMilli, formatPrice, formatYuan2 } from "../../domain/money";
import { el, badge } from "./dom";
import { formatDateTime } from "./time";

export function renderTradeRow(
  store: AppStore,
  trade: Trade,
  onClick: () => void,
): HTMLElement {
  const instrument = store.getInstrument(trade.instrumentId);
  const fees = computeFees(trade.side, trade.priceMilli, trade.quantity, {
    minCommissionCent: trade.minCommissionCent,
    commissionPpm: trade.commissionPpm,
    stampDutyPpm: trade.stampDutyPpm,
  });
  const priceText = instrument
    ? formatPrice(trade.priceMilli, instrument.priceDecimals)
    : formatMilli(trade.priceMilli, 3);
  const backfilled = store.isTradeBackfilled(trade);
  const sideLabel = trade.side === "buy" ? "买入" : "卖出";

  const tags = trade.tags.length
    ? el(
        "div",
        { class: "tag-list" },
        ...trade.tags.map((tag) => el("span", { class: "tag" }, tag)),
      )
    : null;

  return el(
    "button",
    { class: "row trade-row", type: "button", onclick: onClick },
    el(
      "div",
      { class: "row-main" },
      el(
        "div",
        { class: "row-title" },
        el("span", {}, instrument?.name ?? trade.instrumentId),
        badge(sideLabel, trade.side === "buy" ? "badge badge-buy" : "badge badge-sell"),
        backfilled ? badge("历史补录", "badge badge-muted") : null,
      ),
      el(
        "div",
        { class: "row-sub" },
        `${formatDateTime(trade.tradedAt)} · ${priceText} × ${trade.quantity}`,
      ),
      tags,
      trade.rationale
        ? el("div", { class: "row-sub row-note" }, trade.rationale)
        : null,
    ),
    el(
      "div",
      { class: "row-end" },
      el("div", { class: "row-value" }, `¥${formatYuan2(fees.amountMilli)}`),
      el("div", { class: "row-sub" }, `费用 ${formatYuan2(fees.feeMilli)}`),
    ),
  );
}
