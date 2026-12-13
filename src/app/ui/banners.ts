import type { AppStore } from "../store";
import { el } from "./dom";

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
