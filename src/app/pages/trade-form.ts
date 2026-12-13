import type { AppStore } from "../store";
import type { Side, Trade } from "../../domain/types";
import { isTradeable } from "../../domain/instruments";
import { computeFees } from "../../domain/fees";
import {
  formatPrice,
  formatRatePercent,
  formatYuan2,
  parsePercentInput,
  parsePriceToMilli,
  parseYuan2ToMilli,
  roundDiv,
} from "../../domain/money";
import { el, labeled, clear } from "../ui/dom";
import { createInstrumentPicker } from "../ui/instrument-picker";
import {
  fromDateTimeLocal,
  nowMs,
  toDateTimeLocal,
} from "../ui/time";
import { navigate, goBack } from "../router";
import { newId } from "../store";

export interface TradeFormRoute {
  id?: string;
  instrumentId?: string;
}

export function renderTradeForm(store: AppStore, route: TradeFormRoute): HTMLElement {
  const page = el("section", { class: "page" });
  const existing = route.id
    ? store.data.trades.find((trade) => trade.id === route.id)
    : undefined;
  if (route.id && !existing) {
    page.append(
      el(
        "div",
        { class: "card" },
        el("h2", { class: "section-title" }, "交易不存在"),
        el(
          "button",
          { class: "btn", type: "button", onclick: () => navigate("#/records") },
          "返回记录",
        ),
      ),
    );
    return page;
  }

  const initialInstrumentId = existing?.instrumentId ?? route.instrumentId;
  const params = new URLSearchParams(location.hash.split("?")[1] ?? "");
  const sideParam = params.get("side");
  let side: Side =
    existing?.side ?? (sideParam === "sell" ? "sell" : "buy");

  const picker = createInstrumentPicker(store, {
    tradeableOnly: true,
    initialId: initialInstrumentId,
    onChange: () => {
      updatePriceHint();
      renderPreview();
    },
  });

  const sideButtons = el("div", { class: "segmented" });
  const buyButton = el(
    "button",
    { class: "segmented-btn", type: "button", onclick: () => setSide("buy") },
    "买入",
  );
  const sellButton = el(
    "button",
    { class: "segmented-btn", type: "button", onclick: () => setSide("sell") },
    "卖出",
  );
  sideButtons.append(buyButton, sellButton);

  function setSide(next: Side): void {
    side = next;
    buyButton.classList.toggle("active", side === "buy");
    sellButton.classList.toggle("active", side === "sell");
    renderPreview();
  }

  const effectiveInstrument = () => picker.getSelected();
  const priceInput = el("input", {
    class: "input",
    type: "text",
    inputmode: "decimal",
    placeholder: "0.000",
    value: existing
      ? (() => {
          const instrument = store.getInstrument(existing.instrumentId);
          return instrument
            ? formatPrice(existing.priceMilli, instrument.priceDecimals)
            : "";
        })()
      : "",
  }) as HTMLInputElement;
  const quantityInput = el("input", {
    class: "input",
    type: "number",
    inputmode: "numeric",
    min: "1",
    step: "1",
    placeholder: "0",
    value: existing ? String(existing.quantity) : "",
  }) as HTMLInputElement;
  const dateInput = el("input", {
    class: "input",
    type: "datetime-local",
    value: toDateTimeLocal(existing?.tradedAt ?? nowMs()),
  }) as HTMLInputElement;

  const defaultPreset = store.getDefaultFeePreset();
  const presetSelect = el("select", { class: "input select" }) as HTMLSelectElement;
  for (const preset of store.data.feePresets) {
    presetSelect.append(
      el("option", { value: preset.id }, `${preset.name}${preset.isDefault ? "（默认）" : ""}`),
    );
  }
  presetSelect.value = defaultPreset.id;

  const minCommissionInput = el("input", {
    class: "input",
    type: "text",
    inputmode: "decimal",
    value: existing
      ? formatYuan2(existing.minCommissionCent * 10)
      : formatYuan2(defaultPreset.minCommissionCent * 10),
  }) as HTMLInputElement;
  const commissionInput = el("input", {
    class: "input",
    type: "text",
    inputmode: "decimal",
    value: existing
      ? formatRatePercent(existing.commissionPpm).replace("%", "")
      : formatRatePercent(defaultPreset.commissionPpm).replace("%", ""),
  }) as HTMLInputElement;
  const stampDutyInput = el("input", {
    class: "input",
    type: "text",
    inputmode: "decimal",
    value: existing
      ? formatRatePercent(existing.stampDutyPpm).replace("%", "")
      : formatRatePercent(defaultPreset.stampDutyPpm).replace("%", ""),
  }) as HTMLInputElement;

  const accountInput = el("input", {
    class: "input",
    type: "text",
    placeholder: "可选",
    value: existing?.account ?? "",
  }) as HTMLInputElement;
  const rationaleInput = el("textarea", {
    class: "input textarea",
    rows: "3",
    placeholder: "为什么买 / 卖？预期是什么？",
  }) as HTMLTextAreaElement;
  rationaleInput.value = existing?.rationale ?? "";
  const tagsInput = el("input", {
    class: "input",
    type: "text",
    placeholder: "逗号分隔，如：计划内,低吸",
    value: existing?.tags.join(", ") ?? "",
  }) as HTMLInputElement;
  const noteInput = el("textarea", {
    class: "input textarea",
    rows: "2",
    placeholder: "可选备注",
  }) as HTMLTextAreaElement;
  noteInput.value = existing?.note ?? "";

  const priceHint = el("div", { class: "field-hint" });
  const preview = el("div", { class: "fee-preview" });
  const errorBox = el("div", { class: "form-error hidden" });

  const priceField = labeled("价格", priceInput);
  priceField.append(priceHint);

  function updatePriceHint(): void {
    const instrument = effectiveInstrument();
    priceHint.textContent = instrument
      ? `该标的为${instrument.kind === "etf" ? " ETF" : "股票"}，价格最多 ${
          instrument.priceDecimals
        } 位小数`
      : "先选择标的";
  }
  updatePriceHint();

  function currentFeeParams(): {
    minCommissionCent: number;
    commissionPpm: number;
    stampDutyPpm: number;
  } {
    const minMilli = parseYuan2ToMilli(minCommissionInput.value, "最低佣金");
    const minCommissionCent = roundDiv(minMilli, 10);
    if (minCommissionCent < 0) throw new Error("最低佣金不能为负");
    return {
      minCommissionCent,
      commissionPpm: parsePercentInput(commissionInput.value),
      stampDutyPpm: parsePercentInput(stampDutyInput.value),
    };
  }

  function renderPreview(): void {
    clear(preview);
    try {
      const instrument = effectiveInstrument();
      if (!instrument) throw new Error("未选择标的");
      const priceMilli = parsePriceToMilli(
        priceInput.value,
        instrument.priceDecimals,
      );
      const quantity = Number(quantityInput.value);
      if (!Number.isInteger(quantity) || quantity <= 0) {
        throw new Error("数量必须为正整数");
      }
      const feeParams = currentFeeParams();
      const fees = computeFees(side, priceMilli, quantity, feeParams);
      preview.append(
        previewRow("成交额", formatYuan2(fees.amountMilli)),
        previewRow("佣金", formatYuan2(fees.commissionCent * 10)),
        previewRow("印花税", formatYuan2(fees.stampDutyCent * 10)),
        previewRow("总费用", formatYuan2(fees.feeMilli)),
        previewRow("净额", formatYuan2(fees.netMilli), "preview-total"),
      );
    } catch {
      preview.append(el("div", { class: "muted" }, "填写完整后显示费用预览"));
    }
  }

  for (const input of [
    priceInput,
    quantityInput,
    minCommissionInput,
    commissionInput,
    stampDutyInput,
  ]) {
    input.addEventListener("input", renderPreview);
  }

  presetSelect.addEventListener("change", () => {
    const preset = store.getFeePreset(presetSelect.value);
    if (!preset) return;
    minCommissionInput.value = formatYuan2(preset.minCommissionCent * 10);
    commissionInput.value = formatRatePercent(preset.commissionPpm).replace("%", "");
    stampDutyInput.value = formatRatePercent(preset.stampDutyPpm).replace("%", "");
    renderPreview();
  });

  function showError(message: string): void {
    errorBox.textContent = message;
    errorBox.classList.remove("hidden");
  }

  async function save(): Promise<void> {
    errorBox.classList.add("hidden");
    try {
      const instrument = effectiveInstrument();
      if (!instrument) throw new Error("请选择标的");
      if (!isTradeable(instrument.kind)) throw new Error("指数不能记录交易");
      const priceMilli = parsePriceToMilli(
        priceInput.value,
        instrument.priceDecimals,
      );
      const quantity = Number(quantityInput.value);
      if (!Number.isInteger(quantity) || quantity <= 0) {
        throw new Error("数量必须为正整数");
      }
      const feeParams = currentFeeParams();
      const tradedAt = fromDateTimeLocal(dateInput.value);
      const now = nowMs();
      const tags = [
        ...new Set(
          tagsInput.value
            .split(/[,，]/)
            .map((tag) => tag.trim())
            .filter(Boolean),
        ),
      ];
      const trade: Trade = {
        id: existing?.id ?? newId(),
        instrumentId: instrument.id,
        side,
        tradedAt,
        priceMilli,
        quantity,
        minCommissionCent: feeParams.minCommissionCent,
        commissionPpm: feeParams.commissionPpm,
        stampDutyPpm: feeParams.stampDutyPpm,
        account: accountInput.value.trim() || undefined,
        rationale: rationaleInput.value.trim() || undefined,
        tags,
        note: noteInput.value.trim() || undefined,
        createdAt: existing?.createdAt ?? now,
        updatedAt: now,
        syncState: existing?.syncState ?? "local",
      };
      if (existing) await store.updateTrade(trade);
      else await store.addTrade(trade);
      navigate(`#/instrument/${instrument.id}`);
    } catch (error) {
      showError(error instanceof Error ? error.message : "保存失败");
    }
  }

  async function remove(): Promise<void> {
    if (!existing) return;
    if (!window.confirm("删除这笔交易？")) return;
    await store.deleteTrade(existing.id);
    navigate("#/records");
  }

  page.append(
    el(
      "div",
      { class: "form-head" },
      el("h2", { class: "section-title" }, existing ? "编辑交易" : "记一笔"),
    ),
    el(
      "form",
      {
        class: "form",
        onsubmit: (event: Event) => {
          event.preventDefault();
          void save();
        },
      },
      labeled("标的", picker.element),
      labeled("方向", sideButtons),
      el(
        "div",
        { class: "field-row" },
        labeled("时间", dateInput),
        labeled("数量", quantityInput),
      ),
      priceField,
      labeled("费用预设", presetSelect, "选择后会覆盖下面的费用参数"),
      el(
        "details",
        { class: "details" },
        el("summary", {}, "费用参数"),
        el(
          "div",
          { class: "field-row" },
          labeled("最低佣金（元）", minCommissionInput),
          labeled("佣金（%）", commissionInput),
          labeled("印花税（%，卖出）", stampDutyInput),
        ),
      ),
      el("div", { class: "field-label" }, "费用预览"),
      preview,
      el(
        "details",
        { class: "details" },
        el("summary", {}, "更多（理由 / 标签 / 备注）"),
        labeled("理由 / 预期", rationaleInput),
        labeled("标签", tagsInput),
        labeled("账户", accountInput),
        labeled("备注", noteInput),
      ),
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
          ? el("button", { class: "btn btn-danger", type: "button", onclick: () => void remove() }, "删除")
          : null,
      ),
    ),
  );
  setSide(side);
  return page;
}

function previewRow(label: string, value: string, className = ""): HTMLElement {
  return el(
    "div",
    { class: `preview-row ${className}` },
    el("span", { class: "muted" }, label),
    el("span", {}, value),
  );
}
