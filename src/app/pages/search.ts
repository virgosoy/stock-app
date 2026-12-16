import type { AppStore } from "../store";
import type { Instrument } from "../../domain/types";
import { isTradeable } from "../../domain/instruments";
import { clear, el } from "../ui/dom";
import { kindLabel } from "../ui/format";
import { createInstrumentPicker } from "../ui/instrument-picker";
import { navigate } from "../router";

export function renderSearch(store: AppStore): HTMLElement {
  const page = el("section", { class: "page" });
  const actions = el("div", { class: "card hidden" });

  let selected: Instrument | undefined;

  function renderActions(): void {
    clear(actions);
    if (!selected) {
      actions.classList.add("hidden");
      return;
    }
    const instrument = selected;
    actions.classList.remove("hidden");
    const tradeable = isTradeable(instrument.kind);
    const inWatchlist = store.isInWatchlist(instrument.id);

    const buttons: HTMLElement[] = [
      el(
        "button",
        {
          class: `btn ${inWatchlist ? "" : "btn-primary"}`,
          type: "button",
          onclick: async () => {
            await store.toggleWatchlist(instrument.id);
            renderActions();
          },
        },
        inWatchlist ? "移出自选" : "加入自选",
      ),
      el(
        "button",
        {
          class: "btn",
          type: "button",
          onclick: () => navigate(`#/instrument/${instrument.id}`),
        },
        "查看详情",
      ),
    ];
    if (tradeable) {
      buttons.push(
        el(
          "button",
          {
            class: "btn",
            type: "button",
            onclick: () =>
              navigate(`#/trade/new?instrument=${instrument.id}&side=buy`),
          },
          "记一笔",
        ),
        el(
          "button",
          {
            class: "btn",
            type: "button",
            onclick: () => navigate(`#/opening/${instrument.id}`),
          },
          "设置期初持仓",
        ),
      );
    }

    actions.append(
      el(
        "div",
        { class: "instrument-head" },
        el("div", { class: "instrument-name" }, instrument.name),
        el(
          "div",
          { class: "instrument-meta" },
          `${instrument.market.toUpperCase()} ${instrument.code} · ${kindLabel(
            instrument.kind,
          )}`,
        ),
      ),
      el("p", { class: "muted small" }, tradeable ? "可加入自选或记录交易。" : "指数只能加入自选，不能记录交易或设置期初持仓。"),
      el("div", { class: "action-row" }, ...buttons),
    );
  }

  const picker = createInstrumentPicker(store, {
    placeholder: "输入代码 / 名称 / 拼音搜索标的",
    onChange: (instrument) => {
      selected = instrument;
      renderActions();
    },
  });

  const card = el(
    "div",
    { class: "card" },
    el("h2", { class: "section-title" }, "搜索标的"),
    picker.element,
    el(
      "p",
      { class: "muted small" },
      "支持代码、名称与拼音；选中后可加入自选或记录交易。",
    ),
  );

  page.append(card, actions);
  renderActions();
  return page;
}
