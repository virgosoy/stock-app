import "./styles.css";
import { AppStore } from "./app/store";
import { renderApp } from "./app/app";
import { el } from "./app/ui/dom";
import { QuotePoller } from "./quotes/poller";

const root = document.querySelector<HTMLDivElement>("#app");
if (!root) throw new Error("缺少 #app");

root.append(el("div", { class: "loading" }, "加载中…"));

const store = new AppStore();
store
  .init()
  .then(() => {
    renderApp(root, store);
    const poller = new QuotePoller({
      env: {
        now: () => Date.now(),
        isVisible: () => document.visibilityState === "visible",
        setTimeout: (callback, ms) => window.setTimeout(callback, ms),
        clearTimeout: (handle) => window.clearTimeout(handle as number),
      },
      getSettings: () => store.data.polling,
      getInstrumentIds: () => store.quoteInstrumentIds(),
      refresh: async () => {
        const ids = store.quoteInstrumentIds();
        if (ids.length === 0) return false;
        return store.refreshQuotes(ids);
      },
      getLatestQuoteAt: (ids) => store.latestQuoteAt(ids),
      onStateChange: (state) => store.setPollingState(state),
    });
    store.subscribe(() => poller.onStoreChange());
    document.addEventListener("visibilitychange", () =>
      poller.onVisibilityChange(),
    );
    poller.start();
  })
  .catch((error: unknown) => {
    root.replaceChildren(
      el(
        "div",
        { class: "card error-card" },
        el("h1", { class: "title" }, "启动失败"),
        el("p", { class: "muted" }, error instanceof Error ? error.message : String(error)),
        el(
          "button",
          {
            class: "btn btn-primary",
            type: "button",
            onclick: () => location.reload(),
          },
          "重试",
        ),
      ),
    );
  });
