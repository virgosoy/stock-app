import type { AppStore } from "../store";
import { el } from "../ui/dom";
import { formatUnitCost, formatYuan2 } from "../../domain/money";
import { navigate } from "../router";
import { instrumentsBanner } from "../ui/banners";
import { renderQuoteBar, renderQuoteLine } from "../ui/quote";

function signedYuan(milli: number): string {
  const sign = milli > 0 ? "+" : milli < 0 ? "-" : "";
  return `${sign}${formatYuan2(Math.abs(milli))}`;
}

function stat(label: string, value: string, tone = ""): HTMLElement {
  return el(
    "div",
    { class: `stat ${tone}` },
    el("div", { class: "stat-label" }, label),
    el("div", { class: "stat-value" }, value),
  );
}

export function renderPositions(store: AppStore): HTMLElement {
  const page = el("section", { class: "page" });
  const banner = instrumentsBanner(store);
  if (banner) page.append(banner);

  const positions = store
    .getPositions()
    .sort((a, b) => b.costMilli - a.costMilli);
  const totalCost = positions.reduce((sum, item) => sum + item.costMilli, 0);
  const totalRealized = positions.reduce(
    (sum, item) => sum + item.realizedMilli,
    0,
  );

  const quoteIds = [
    ...positions.map((position) => position.instrumentId),
    ...store.data.watchlist.map((item) => item.instrumentId),
  ];
  page.append(renderQuoteBar(store, quoteIds));

  page.append(
    el(
      "div",
      { class: "summary-grid" },
      stat("持仓成本", `¥${formatYuan2(totalCost)}`),
      stat(
        "已实现盈亏",
        signedYuan(totalRealized),
        totalRealized > 0 ? "up" : totalRealized < 0 ? "down" : "",
      ),
    ),
  );

  if (positions.length === 0) {
    page.append(
      el(
        "div",
        { class: "empty" },
        el("div", { class: "empty-title" }, "还没有持仓"),
        el("p", { class: "muted" }, "先初始化持仓，或记录第一笔交易。"),
        el(
          "div",
          { class: "empty-actions" },
          el(
            "button",
            {
              class: "btn btn-primary",
              type: "button",
              onclick: () => navigate("#/records"),
            },
            "去记录交易",
          ),
        ),
      ),
    );
  } else {
    const list = el("div", { class: "card list" });
    for (const position of positions) {
      const instrument = store.getInstrument(position.instrumentId);
      const name = instrument?.name ?? position.instrumentId;
      const code = instrument?.code ?? "";
      list.append(
        el(
          "button",
          {
            class: "row",
            type: "button",
            onclick: () => navigate(`#/instrument/${position.instrumentId}`),
          },
          el(
            "div",
            { class: "row-main" },
            el(
              "div",
              { class: "row-title" },
              el("span", {}, name),
              code ? el("span", { class: "muted" }, code) : null,
              position.quantity < 0
                ? el("span", { class: "badge badge-warn" }, "持仓为负")
                : null,
            ),
            el(
              "div",
              { class: "row-sub" },
              `数量 ${position.quantity} · 单位成本 ${formatUnitCost(
                position.costMilli,
                position.quantity,
              )}`,
            ),
            renderQuoteLine(store, position.instrumentId),
          ),
          el(
            "div",
            { class: "row-end" },
            el("div", { class: "row-value" }, `¥${formatYuan2(position.costMilli)}`),
            el(
              "div",
              {
                class: `row-sub ${
                  position.realizedMilli > 0
                    ? "up"
                    : position.realizedMilli < 0
                      ? "down"
                      : ""
                }`,
              },
              `已实现 ${signedYuan(position.realizedMilli)}`,
            ),
          ),
        ),
      );
    }
    page.append(list);
  }

  if (store.data.watchlist.length > 0) {
    const watchSection = el("div", { class: "section" });
    watchSection.append(el("h2", { class: "section-title" }, "自选"));
    const watchList = el("div", { class: "card list" });
    for (const item of store.data.watchlist) {
      const instrument = store.getInstrument(item.instrumentId);
      watchList.append(
        el(
          "button",
          {
            class: "row",
            type: "button",
            onclick: () => navigate(`#/instrument/${item.instrumentId}`),
          },
          el(
            "div",
            { class: "row-main" },
            el(
              "div",
              { class: "row-title" },
              el("span", {}, instrument?.name ?? item.instrumentId),
              instrument ? el("span", { class: "muted" }, instrument.code) : null,
            ),
            renderQuoteLine(store, item.instrumentId),
          ),
          el("span", { class: "row-end muted" }, "›"),
        ),
      );
    }
    watchSection.append(watchList);
    page.append(watchSection);
  }

  page.append(
    el(
      "p",
      { class: "muted small page-footnote" },
      store.legacyCharsetUnsupported
        ? "当前环境不支持 GBK/GB18030 解码，行情仅使用东方财富源；行情失败不影响交易记录。"
        : "行情优先东方财富，失败自动切换腾讯、新浪；开市时段自动刷新，行情失败不影响交易记录。",
    ),
  );

  return page;
}
