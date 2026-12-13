import type { Instrument } from "../../domain/types";
import { isTradeable, searchInstruments } from "../../domain/instruments";
import type { AppStore } from "../store";
import { el, clear } from "./dom";

export interface InstrumentPicker {
  element: HTMLElement;
  getSelected(): Instrument | undefined;
  setSelected(instrument: Instrument | undefined): void;
}

export interface PickerOptions {
  tradeableOnly?: boolean;
  initialId?: string;
  placeholder?: string;
  onChange?: (instrument: Instrument | undefined) => void;
}

export function createInstrumentPicker(
  store: AppStore,
  options: PickerOptions = {},
): InstrumentPicker {
  let selected = options.initialId
    ? store.getInstrument(options.initialId)
    : undefined;

  const input = el("input", {
    class: "input",
    type: "search",
    placeholder: options.placeholder ?? "输入代码 / 名称 / 拼音",
    autocomplete: "off",
    autocapitalize: "off",
    spellcheck: "false",
  }) as HTMLInputElement;

  const results = el("div", { class: "picker-results" });
  const selectedBox = el("div", { class: "picker-selected" });

  const element = el(
    "div",
    { class: "picker" },
    input,
    results,
    selectedBox,
  );

  function renderSelected(): void {
    clear(selectedBox);
    if (!selected) {
      selectedBox.append(
        el("span", { class: "muted" }, "未选择标的"),
      );
      return;
    }
    const kindText =
      selected.kind === "stock" ? "股票" : selected.kind === "etf" ? "ETF" : "指数";
    selectedBox.append(
      el(
        "div",
        { class: "selected-chip" },
        el("span", { class: "selected-name" }, selected.name),
        el("span", { class: "muted" }, `${selected.code} · ${kindText}`),
        el(
          "button",
          {
            class: "link-btn",
            type: "button",
            onclick: () => {
              selected = undefined;
              input.value = "";
              input.classList.remove("hidden");
              renderSelected();
              options.onChange?.(undefined);
              input.focus();
            },
          },
          "更换",
        ),
      ),
    );
  }

  function choose(instrument: Instrument): void {
    if (options.tradeableOnly && !isTradeable(instrument.kind)) {
      return;
    }
    selected = instrument;
    input.value = "";
    clear(results);
    input.classList.add("hidden");
    renderSelected();
    options.onChange?.(instrument);
  }

  function renderResults(): void {
    clear(results);
    const query = input.value;
    if (!query.trim()) return;
    if (store.instrumentsError) {
      results.append(el("div", { class: "muted" }, store.instrumentsError));
      return;
    }
    const matches = searchInstruments(store.instruments, query, 12).filter(
      (instrument) => !options.tradeableOnly || isTradeable(instrument.kind),
    );
    if (matches.length === 0) {
      results.append(el("div", { class: "muted" }, "没有匹配的标的"));
      return;
    }
    for (const instrument of matches) {
      const kindText =
        instrument.kind === "stock"
          ? "股票"
          : instrument.kind === "etf"
            ? "ETF"
            : "指数";
      results.append(
        el(
          "button",
          {
            class: "picker-item",
            type: "button",
            onclick: () => choose(instrument),
          },
          el("span", { class: "picker-name" }, instrument.name),
          el(
            "span",
            { class: "muted" },
            `${instrument.market.toUpperCase()} ${instrument.code} · ${kindText}`,
          ),
        ),
      );
    }
  }

  input.addEventListener("input", renderResults);
  input.addEventListener("focus", () => {
    if (!selected) input.classList.remove("hidden");
  });

  if (selected) {
    input.classList.add("hidden");
  }
  renderSelected();

  return {
    element,
    getSelected: () => selected,
    setSelected: (instrument) => {
      selected = instrument;
      if (selected) input.classList.add("hidden");
      else input.classList.remove("hidden");
      renderSelected();
    },
  };
}
