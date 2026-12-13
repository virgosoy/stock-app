import type { AppStore } from "../store";
import type { Side } from "../../domain/types";
import { el, clear } from "../ui/dom";
import { renderTradeRow } from "../ui/trade-row";
import { navigate } from "../router";

export function renderRecords(store: AppStore): HTMLElement {
  const page = el("section", { class: "page" });
  let filterText = "";
  let side: Side | "all" = "all";

  const count = el("span", { class: "muted" }, `${store.data.trades.length} 笔`);
  const search = el("input", {
    class: "input",
    type: "search",
    placeholder: "过滤标的 / 理由 / 标签",
    autocomplete: "off",
  }) as HTMLInputElement;

  const sideSelect = el(
    "select",
    { class: "input select" },
    el("option", { value: "all" }, "全部方向"),
    el("option", { value: "buy" }, "买入"),
    el("option", { value: "sell" }, "卖出"),
  ) as HTMLSelectElement;

  const list = el("div", { class: "card list" });

  const addButton = el(
    "button",
    {
      class: "btn btn-primary",
      type: "button",
      onclick: () => navigate("#/trade/new"),
    },
    "记一笔",
  );

  const toolbar = el(
    "div",
    { class: "toolbar" },
    el("div", { class: "toolbar-title" }, el("h2", { class: "section-title" }, "交易记录"), count),
    addButton,
  );

  const filters = el(
    "div",
    { class: "filters" },
    search,
    sideSelect,
  );

  function renderList(): void {
    clear(list);
    const query = filterText.trim().toLowerCase();
    const trades = store.data.trades
      .filter((trade) => {
        if (side !== "all" && trade.side !== side) return false;
        if (!query) return true;
        const instrument = store.getInstrument(trade.instrumentId);
        const haystack = [
          trade.instrumentId,
          instrument?.name ?? "",
          instrument?.code ?? "",
          trade.rationale ?? "",
          trade.note ?? "",
          ...trade.tags,
        ]
          .join(" ")
          .toLowerCase();
        return haystack.includes(query);
      })
      .sort((a, b) => b.tradedAt - a.tradedAt);

    if (trades.length === 0) {
      list.append(
        el(
          "div",
          { class: "empty empty-inline" },
          el("div", { class: "empty-title" }, "没有匹配的交易"),
          el("p", { class: "muted" }, "换个筛选条件，或记一笔。"),
        ),
      );
      return;
    }
    for (const trade of trades) {
      list.append(
        renderTradeRow(store, trade, () => navigate(`#/trade/${trade.id}`)),
      );
    }
  }

  search.addEventListener("input", () => {
    filterText = search.value;
    renderList();
  });
  sideSelect.addEventListener("change", () => {
    side = sideSelect.value as Side | "all";
    renderList();
  });

  page.append(toolbar, filters, list);
  renderList();
  return page;
}
