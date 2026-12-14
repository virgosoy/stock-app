import type { AppStore } from "../store";
import { el } from "./dom";
import { formatTime } from "./time";

export function instrumentsBanner(store: AppStore): HTMLElement | null {
  if (store.instrumentsError) {
    return el(
      "div",
      { class: "banner banner-error" },
      `代码表不可用：${store.instrumentsError}。搜索与名称显示会受限。`,
    );
  }
  if (store.isSeedInstruments) {
    return el(
      "div",
      { class: "banner banner-warn" },
      `当前是种子代码表（${store.instruments.length} 条），仅用于开发。运行 npm run build:instruments 生成完整表。`,
    );
  }
  return null;
}

export function quoteErrorBanner(store: AppStore): HTMLElement | null {
  if (!store.quoteError) return null;
  const summary =
    store.quoteLastSuccessAt !== null
      ? `行情不可用，最后成功 ${formatTime(store.quoteLastSuccessAt)}`
      : "行情不可用，尚未成功获取行情";
  return el(
    "div",
    { class: "banner banner-error" },
    summary,
    el("span", { class: "banner-detail" }, `（${store.quoteError}）`),
  );
}
