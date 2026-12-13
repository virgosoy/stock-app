import type { AppStore } from "../store";
import type { OpeningPosition } from "../../domain/types";
import {
  formatUnitCost,
  parsePriceToMilli,
} from "../../domain/money";
import { el, labeled, append } from "../ui/dom";
import { fromDateTimeLocal, nowMs, toDateTimeLocal } from "../ui/time";
import { navigate, goBack } from "../router";
import { newId } from "../store";

export function renderOpeningForm(
  store: AppStore,
  instrumentId: string,
): HTMLElement {
  const page = el("section", { class: "page" });
  const instrument = store.getInstrument(instrumentId);
  if (!instrument) {
    page.append(
      el(
        "div",
        { class: "card" },
        el("h2", { class: "section-title" }, "标的不存在"),
        el(
          "button",
          { class: "btn", type: "button", onclick: () => goBack() },
          "返回",
        ),
      ),
    );
    return page;
  }
  if (instrument.kind === "index") {
    page.append(
      el(
        "div",
        { class: "card" },
        el("h2", { class: "section-title" }, "指数不能设期初持仓"),
        el(
          "button",
          { class: "btn", type: "button", onclick: () => goBack() },
          "返回",
        ),
      ),
    );
    return page;
  }

  const target = instrument;
  const existing = store.getOpeningFor(instrument.id);
  const position = store.getPositionFor(instrument.id);

  const dateInput = el("input", {
    class: "input",
    type: "datetime-local",
    value: toDateTimeLocal(existing?.effectiveAt ?? nowMs()),
  }) as HTMLInputElement;
  const quantityInput = el("input", {
    class: "input",
    type: "number",
    inputmode: "numeric",
    min: "1",
    step: "1",
    value: existing ? String(existing.quantity) : "",
  }) as HTMLInputElement;
  const unitCostInput = el("input", {
    class: "input",
    type: "text",
    inputmode: "decimal",
    placeholder: "0.000",
    value: existing
      ? formatUnitCost(existing.costMilli, existing.quantity)
      : "",
  }) as HTMLInputElement;
  const noteInput = el("textarea", {
    class: "input textarea",
    rows: "2",
  }) as HTMLTextAreaElement;
  noteInput.value = existing?.note ?? "";
  const errorBox = el("div", { class: "form-error hidden" });

  function showError(message: string): void {
    errorBox.textContent = message;
    errorBox.classList.remove("hidden");
  }

  async function save(): Promise<void> {
    errorBox.classList.add("hidden");
    try {
      const quantity = Number(quantityInput.value);
      if (!Number.isInteger(quantity) || quantity <= 0) {
        throw new Error("数量必须为正整数");
      }
      const unitCostMilli = parsePriceToMilli(unitCostInput.value, 3, "单位成本");
      const costMilli = unitCostMilli * quantity;
      if (!Number.isSafeInteger(costMilli)) throw new Error("总成本超出范围");
      const now = nowMs();
      const opening: OpeningPosition = {
        id: existing?.id ?? newId(),
        instrumentId: target.id,
        effectiveAt: fromDateTimeLocal(dateInput.value),
        quantity,
        costMilli,
        note: noteInput.value.trim() || undefined,
        createdAt: existing?.createdAt ?? now,
        updatedAt: now,
        syncState: existing?.syncState ?? "local",
      };
      await store.upsertOpening(opening);
      navigate(`#/instrument/${target.id}`);
    } catch (error) {
      showError(error instanceof Error ? error.message : "保存失败");
    }
  }

  async function remove(): Promise<void> {
    if (!existing) return;
    if (!window.confirm("删除期初持仓？该标的之后的持仓将按全部交易重算。")) return;
    await store.removeOpening(existing.id);
    navigate(`#/instrument/${target.id}`);
  }

  const head = el(
    "div",
    { class: "instrument-head" },
    el("div", { class: "instrument-name" }, `${instrument.name} · 期初持仓`),
    el(
      "div",
      { class: "instrument-meta" },
      "保存的是总成本；单位成本只用于录入与显示，不单独存储。",
    ),
  );
  const banner = position
    ? el(
        "div",
        { class: "banner banner-info" },
        `当前窗口 ${position.tradeCount} 笔交易，历史补录 ${position.historicalTradeCount} 笔；修改生效时间后会按新窗口重算。`,
      )
    : null;
  const form = el(
    "form",
    {
      class: "form",
      onsubmit: (event: Event) => {
        event.preventDefault();
        void save();
      },
    },
    labeled("生效时间", dateInput),
    el(
      "div",
      { class: "field-row" },
      labeled("数量", quantityInput),
      labeled("单位成本（元）", unitCostInput, "最多 3 位小数"),
    ),
    labeled("备注", noteInput),
    errorBox,
    el(
      "div",
      { class: "form-actions" },
      el("button", { class: "btn btn-primary", type: "submit" }, "保存"),
      el(
        "button",
        { class: "btn", type: "button", onclick: () => goBack() },
        "取消",
      ),
      existing
        ? el(
            "button",
            { class: "btn btn-danger", type: "button", onclick: () => void remove() },
            "删除",
          )
        : null,
    ),
  );
  append(page, [head, banner, form]);
  return page;
}
