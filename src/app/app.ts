import type { AppStore } from "./store";
import { clear, el } from "./ui/dom";
import { bridgeLabel } from "./ui/bridge";
import { quoteErrorBanner } from "./ui/banners";
import { goBack, navigate, parseRoute, type Route } from "./router";
import { renderPositions } from "./pages/positions";
import { renderRecords } from "./pages/records";
import { renderSettings } from "./pages/settings";
import { renderInstrument } from "./pages/instrument";
import { renderSearch } from "./pages/search";
import { renderTradeForm } from "./pages/trade-form";
import { renderOpeningForm } from "./pages/opening-form";
import { isQuoteSnapshotStale, normalizePolling } from "../domain/polling";

const TABS = [
  { hash: "#/positions", label: "持仓", name: "positions" },
  { hash: "#/records", label: "记录", name: "records" },
  { hash: "#/settings", label: "设置", name: "settings" },
] as const;

function titleFor(route: Route, store: AppStore): string {
  switch (route.name) {
    case "positions":
      return "持仓";
    case "records":
      return "记录";
    case "settings":
      return "设置";
    case "search":
      return "搜索标的";
    case "instrument":
      return store.instrumentName(route.id);
    case "trade":
      return route.id ? "编辑交易" : "记一笔";
    case "opening":
      return "期初持仓";
  }
}

function isTabRoute(route: Route): boolean {
  return route.name === "positions" || route.name === "records" || route.name === "settings";
}

function activeTab(route: Route): string {
  if (route.name === "records" || route.name === "trade") return "records";
  if (route.name === "settings") return "settings";
  return "positions";
}
export function renderApp(root: HTMLElement, store: AppStore): void {
  clear(root);

  const title = el("h1", { class: "title" }, "持仓");
  const back = el(
    "button",
    {
      class: "icon-btn",
      type: "button",
      onclick: () => goBack(),
      "aria-label": "返回",
    },
    "‹",
  );
  const status = el("span", { class: "bridge-status" }, bridgeLabel());
  const header = el("header", { class: "topbar" }, back, title, status);
  const main = el("main", { class: "main" });
  const tabbar = el("nav", { class: "tabbar" });
  const tabButtons = new Map<string, HTMLButtonElement>();

  for (const tab of TABS) {
    const button = el(
      "button",
      {
        class: "tab",
        type: "button",
        onclick: () => navigate(tab.hash),
      },
      el("span", { class: "tab-icon" }, tab.label.slice(0, 1)),
      el("span", {}, tab.label),
    ) as HTMLButtonElement;
    tabButtons.set(tab.name, button);
    tabbar.append(button);
  }

  root.append(header, main, tabbar);

  let lastHash = "";
  let lastStaleSignature = "";

  function staleSignature(): string {
    const now = Date.now();
    const { intervalMs } = normalizePolling(store.data.polling);
    return [...store.quotes.values()]
      .map(
        (quote) =>
          `${quote.instrumentId}:${
            isQuoteSnapshotStale(quote, now, intervalMs) ? 1 : 0
          }`,
      )
      .sort()
      .join("|");
  }

  function render(): void {
    lastStaleSignature = staleSignature();
    const route = parseRoute(location.hash);
    const hash = location.hash || "#/positions";
    if (hash !== lastHash) {
      lastHash = hash;
      window.scrollTo({ top: 0 });
    }

    title.textContent = titleFor(route, store);
    back.classList.toggle("hidden", isTabRoute(route));
    for (const [name, button] of tabButtons) {
      button.classList.toggle("active", name === activeTab(route));
    }

    clear(main);
    const quoteBanner = quoteErrorBanner(store);
    if (quoteBanner) main.append(quoteBanner);
    try {
      switch (route.name) {
        case "positions":
          main.append(renderPositions(store));
          break;
        case "records":
          main.append(renderRecords(store));
          break;
        case "settings":
          main.append(renderSettings(store));
          break;
        case "search":
          main.append(renderSearch(store));
          break;
        case "instrument":
          main.append(renderInstrument(store, route.id));
          break;
        case "trade":
          main.append(renderTradeForm(store, route));
          break;
        case "opening":
          main.append(renderOpeningForm(store, route.instrumentId));
          break;
      }
    } catch (error) {
      main.append(
        el(
          "div",
          { class: "card" },
          el("h2", { class: "section-title" }, "页面渲染失败"),
          el("p", { class: "muted" }, error instanceof Error ? error.message : String(error)),
        ),
      );
    }
  }

  store.subscribe((scope) => {
    const route = parseRoute(location.hash);
    if (scope === "gist" || scope === "backup") return;
    if (route.name === "trade" || route.name === "opening" || route.name === "search") return;
    if (route.name === "settings" && scope === "quotes") return;
    render();
  });
  window.addEventListener("hashchange", render);
  window.setInterval(() => {
    const route = parseRoute(location.hash);
    if (
      route.name === "trade" ||
      route.name === "opening" ||
      route.name === "search" ||
      route.name === "settings"
    ) {
      return;
    }
    const next = staleSignature();
    if (next !== lastStaleSignature) render();
  }, 1000);
  render();
}
