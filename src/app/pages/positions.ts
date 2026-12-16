import type { AppStore } from "../store";
import { el } from "../ui/dom";
import { formatUnitCost, formatYuan2 } from "../../domain/money";
import { summarizePositions, valuePosition } from "../../domain/portfolio";
import { navigate } from "../router";
import { instrumentsBanner } from "../ui/banners";
import { signTone, signedYuan } from "../ui/format";
import { renderQuoteBar, renderQuoteLine } from "../ui/quote";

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
  const summary = summarizePositions(positions, store.quotes);

  const quoteIds = [
    ...positions.map((position) => position.instrumentId),
    ...store.data.watchlist.map((item) => item.instrumentId),
  ];
  page.append(renderQuoteBar(store, quoteIds));

  page.append(
    el(
      "div",
      { class: "summary-grid" },
      stat(
        "总市值",
        summary.totalMarketValueMilli === null
          ? "—"
          : `¥${formatYuan2(summary.totalMarketValueMilli)}`,
      ),
      stat(
        "总盈亏",
        summary.totalFloatingPnlMilli === null
          ? "—"
          : signedYuan(summary.totalFloatingPnlMilli),
        signTone(summary.totalFloatingPnlMilli),
      ),
      stat("成本总额", `¥${formatYuan2(totalCost)}`),
      stat(
        "已实现盈亏",
        signedYuan(totalRealized),
        signTone(totalRealized),
      ),
    ),
  );

  if (summary.missingQuoteCount > 0) {
    const allMissing =
      positions.length > 0 &&
      summary.missingQuoteCount ===
        positions.filter((position) => position.quantity !== 0).length;
    page.append(
      el(
        "div",
        { class: "banner banner-warn" },
        allMissing
          ? "持仓均无行情，总市值与总盈亏暂无法计算。"
          : "部分持仓无行情，总市值与总盈亏仅汇总有行情的持仓。",
      ),
    );
  }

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
      const valuation = valuePosition(
        position,
        store.getQuote(position.instrumentId),
      );
      const pnlTone = signTone(valuation.floatingPnlMilli);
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
              `数量 ${position.quantity} · 成本总额 ¥${formatYuan2(
                position.costMilli,
              )} · 单位成本 ${formatUnitCost(
                position.costMilli,
                position.quantity,
              )}`,
            ),
            renderQuoteLine(store, position.instrumentId),
          ),
          el(
            "div",
            { class: "row-end" },
            el(
              "div",
              { class: "row-value" },
              valuation.marketValueMilli === null
                ? "市值 —"
                : `市值 ¥${formatYuan2(valuation.marketValueMilli)}`,
            ),
            el(
              "div",
              { class: `row-sub ${pnlTone}` },
              valuation.floatingPnlMilli === null
                ? "浮动 —"
                : `浮动 ${signedYuan(valuation.floatingPnlMilli)}`,
            ),
          ),
        ),
      );
    }
    page.append(list);
  }

  const watchlist = store.data.watchlist;
  const watchSection = el("div", { class: "section" });
  const watchHeader = el(
    "div",
    { class: "toolbar" },
    el(
      "div",
      { class: "toolbar-title" },
      el("h2", { class: "section-title" }, "自选"),
    ),
  );
  if (watchlist.length > 0) {
    watchHeader.append(
      el(
        "button",
        {
          class: "btn btn-small",
          type: "button",
          onclick: () => navigate("#/search"),
        },
        "搜索标的",
      ),
    );
  }
  watchSection.append(watchHeader);

  if (watchlist.length === 0) {
    watchSection.append(
      el(
        "div",
        { class: "empty empty-inline" },
        el("div", { class: "empty-title" }, "还没有自选"),
        el("p", { class: "muted" }, "搜索标的并加入自选，随时查看行情。"),
        el(
          "div",
          { class: "empty-actions" },
          el(
            "button",
            {
              class: "btn btn-primary",
              type: "button",
              onclick: () => navigate("#/search"),
            },
            "搜索标的",
          ),
        ),
      ),
    );
  } else {
    const watchList = el("div", { class: "card list" });
    for (const item of watchlist) {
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
  }
  page.append(watchSection);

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
