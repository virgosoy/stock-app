import "./styles.css";
import { AppStore } from "./app/store";
import { renderApp } from "./app/app";
import { el } from "./app/ui/dom";

const root = document.querySelector<HTMLDivElement>("#app");
if (!root) throw new Error("缺少 #app");

root.append(el("div", { class: "loading" }, "加载中…"));

const store = new AppStore();
store
  .init()
  .then(() => renderApp(root, store))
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
