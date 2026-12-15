import type { AppStore } from "../store";
import type { FeePreset } from "../../domain/types";
import {
  formatRatePercent,
  formatUnitCost,
  formatYuan2,
  parsePercentInput,
  parseYuan2ToMilli,
  roundDiv,
} from "../../domain/money";
import { el, clear, labeled, badge } from "../ui/dom";
import { navigate } from "../router";
import { newId } from "../store";
import { bridgeLabel } from "../ui/bridge";
import { instrumentsBanner } from "../ui/banners";
import { formatDateTime } from "../ui/time";
import {
  POLLING_MAX_MS,
  POLLING_MIN_MS,
  normalizePolling,
} from "../../domain/polling";

function sectionCard(title: string, ...children: Array<Node | string | null>): HTMLElement {
  return el(
    "div",
    { class: "card" },
    el("h2", { class: "section-title" }, title),
    ...children,
  );
}

export function renderSettings(store: AppStore): HTMLElement {
  const page = el("section", { class: "page" });
  const banner = instrumentsBanner(store);
  if (banner) page.append(banner);
  page.append(renderFeePresets(store));
  page.append(renderOpenings(store));
  page.append(renderPolling(store));
  page.append(renderStorage(store));
  page.append(renderAbout(store));
  return page;
}

function renderFeePresets(store: AppStore): HTMLElement {
  const card = el("div", { class: "card" });
  const list = el("div", { class: "list" });
  const editor = el("div");

  function renderList(): void {
    clear(list);
    for (const preset of store.data.feePresets) {
      list.append(
        el(
          "div",
          { class: "list-row" },
          el(
            "div",
            { class: "row-main" },
            el(
              "div",
              { class: "row-title" },
              el("span", {}, preset.name),
              preset.isDefault ? badge("默认", "badge") : null,
            ),
            el(
              "div",
              { class: "row-sub" },
              `最低 ${formatYuan2(preset.minCommissionCent * 10)} 元 · 佣金 ${formatRatePercent(preset.commissionPpm)} · 印花税 ${formatRatePercent(preset.stampDutyPpm)}`,
            ),
          ),
          el(
            "div",
            { class: "row-actions" },
            !preset.isDefault
              ? smallButton("设为默认", () => {
                  void store.saveFeePresets(
                    store.data.feePresets.map((item) => ({
                      ...item,
                      isDefault: item.id === preset.id,
                    })),
                  );
                })
              : null,
            smallButton("编辑", () => openEditor(preset)),
            store.data.feePresets.length > 1
              ? smallButton("删除", () => {
                  const remaining = store.data.feePresets.filter(
                    (item) => item.id !== preset.id,
                  );
                  if (!remaining.some((item) => item.isDefault)) {
                    remaining[0].isDefault = true;
                  }
                  void store.saveFeePresets(remaining);
                }, "btn-danger")
              : null,
          ),
        ),
      );
    }
  }

  function openEditor(preset?: FeePreset): void {
    clear(editor);
    const nameInput = el("input", {
      class: "input",
      type: "text",
      value: preset?.name ?? "",
      placeholder: "如：默认 / 万一免五",
    }) as HTMLInputElement;
    const minCommissionInput = el("input", {
      class: "input",
      type: "text",
      inputmode: "decimal",
      value: preset ? formatYuan2(preset.minCommissionCent * 10) : "5.00",
    }) as HTMLInputElement;
    const commissionInput = el("input", {
      class: "input",
      type: "text",
      inputmode: "decimal",
      value: preset
        ? formatRatePercent(preset.commissionPpm).replace("%", "")
        : "0.025",
    }) as HTMLInputElement;
    const stampInput = el("input", {
      class: "input",
      type: "text",
      inputmode: "decimal",
      value: preset
        ? formatRatePercent(preset.stampDutyPpm).replace("%", "")
        : "0.05",
    }) as HTMLInputElement;
    const error = el("div", { class: "form-error hidden" });

    async function save(): Promise<void> {
      error.classList.add("hidden");
      try {
        const name = nameInput.value.trim();
        if (!name) throw new Error("预设名称不能为空");
        const minMilli = parseYuan2ToMilli(minCommissionInput.value, "最低佣金");
        const minCommissionCent = roundDiv(minMilli, 10);
        const next: FeePreset = {
          id: preset?.id ?? newId(),
          name,
          minCommissionCent,
          commissionPpm: parsePercentInput(commissionInput.value),
          stampDutyPpm: parsePercentInput(stampInput.value),
          isDefault: preset?.isDefault ?? false,
        };
        const presets = preset
          ? store.data.feePresets.map((item) =>
              item.id === preset.id ? next : item,
            )
          : [...store.data.feePresets, next];
        await store.saveFeePresets(presets);
        clear(editor);
      } catch (caught) {
        error.textContent = caught instanceof Error ? caught.message : "保存失败";
        error.classList.remove("hidden");
      }
    }

    editor.append(
      el(
        "div",
        { class: "inline-form" },
        el("div", { class: "field-label" }, preset ? "编辑预设" : "新增预设"),
        el(
          "div",
          { class: "field-row" },
          labeled("名称", nameInput),
          labeled("最低佣金（元）", minCommissionInput),
        ),
        el(
          "div",
          { class: "field-row" },
          labeled("佣金（%）", commissionInput),
          labeled("印花税（%，卖出）", stampInput),
        ),
        error,
        el(
          "div",
          { class: "form-actions" },
          el(
            "button",
            { class: "btn btn-primary", type: "button", onclick: () => void save() },
            "保存",
          ),
          el(
            "button",
            { class: "btn", type: "button", onclick: () => clear(editor) },
            "取消",
          ),
        ),
      ),
    );
  }

  card.append(
    el(
      "div",
      { class: "card-head" },
      el("h2", { class: "section-title" }, "费用预设"),
      smallButton("新增", () => openEditor()),
    ),
    list,
    editor,
  );
  renderList();
  return card;
}

function renderOpenings(store: AppStore): HTMLElement {
  const card = el("div", { class: "card" });
  card.append(el("h2", { class: "section-title" }, "期初持仓"));
  if (store.data.openingPositions.length === 0) {
    card.append(el("p", { class: "muted" }, "还没有期初持仓。从标的详情页设置。"));
    return card;
  }
  const list = el("div", { class: "list" });
  for (const opening of store.data.openingPositions) {
    const instrument = store.getInstrument(opening.instrumentId);
    list.append(
      el(
        "div",
        { class: "list-row" },
        el(
          "div",
          { class: "row-main" },
          el(
            "div",
            { class: "row-title" },
            el("span", {}, instrument?.name ?? opening.instrumentId),
            instrument ? el("span", { class: "muted" }, instrument.code) : null,
          ),
          el(
            "div",
            { class: "row-sub" },
            `${formatDateTime(opening.effectiveAt)} · 数量 ${opening.quantity} · 总成本 ¥${formatYuan2(opening.costMilli)} · 单位成本 ${formatUnitCost(opening.costMilli, opening.quantity)}`,
          ),
        ),
        el(
          "div",
          { class: "row-actions" },
          smallButton("编辑", () =>
            navigate(`#/opening/${opening.instrumentId}`),
          ),
          smallButton(
            "删除",
            () => {
              if (!window.confirm("删除这条期初持仓？")) return;
              void store.removeOpening(opening.id);
            },
            "btn-danger",
          ),
        ),
      ),
    );
  }
  card.append(list);
  return card;
}

function renderPolling(store: AppStore): HTMLElement {
  const card = el("div", { class: "card" });
  const current = normalizePolling(store.data.polling);
  const minSeconds = POLLING_MIN_MS / 1000;
  const maxSeconds = POLLING_MAX_MS / 1000;

  const enabledInput = el("input", {
    type: "checkbox",
    checked: current.enabled,
  }) as HTMLInputElement;
  const secondsInput = el("input", {
    class: "input",
    type: "number",
    inputmode: "numeric",
    min: String(minSeconds),
    max: String(maxSeconds),
    step: "1",
    value: String(current.intervalMs / 1000),
    disabled: !current.enabled,
  }) as HTMLInputElement;
  const error = el("div", { class: "form-error hidden" });

  enabledInput.addEventListener("change", () => {
    void store.savePolling({
      enabled: enabledInput.checked,
      intervalMs: current.intervalMs,
    });
  });

  secondsInput.addEventListener("change", () => {
    const seconds = Number(secondsInput.value);
    if (
      !Number.isFinite(seconds) ||
      !Number.isInteger(seconds) ||
      seconds < minSeconds ||
      seconds > maxSeconds
    ) {
      error.textContent = `间隔需为 ${minSeconds}–${maxSeconds} 秒的整数`;
      error.classList.remove("hidden");
      secondsInput.value = String(current.intervalMs / 1000);
      return;
    }
    void store.savePolling({
      enabled: current.enabled,
      intervalMs: seconds * 1000,
    });
  });

  card.append(
    el("h2", { class: "section-title" }, "行情刷新"),
    labeled(
      "自动刷新",
      enabledInput,
      "仅在开市时段且页面可见时自动轮询；页面不可见或休市时暂停，恢复可见时立即刷新一次。修改后立即生效。",
    ),
    labeled(`轮询间隔（${minSeconds}–${maxSeconds} 秒）`, secondsInput),
    error,
  );
  return card;
}

function renderStorage(store: AppStore): HTMLElement {
  const card = el("div", { class: "card" });
  const status = el("div", { class: "muted" }, "读取存储状态…");
  const persistButton = el(
    "button",
    {
      class: "btn btn-small",
      type: "button",
      onclick: async () => {
        try {
          await navigator.storage?.persist?.();
        } finally {
          await update();
        }
      },
    },
    "申请持久化",
  );

  async function update(): Promise<void> {
    clear(status);
    try {
      const persisted = (await navigator.storage?.persisted?.()) ?? false;
      const estimate = (await navigator.storage?.estimate?.()) ?? {};
      const usage = estimate.usage ? (estimate.usage / 1024 / 1024).toFixed(1) : "?";
      status.append(
        el("div", {}, `持久化存储：${persisted ? "已获得" : "未获得"}`),
        el("div", {}, `已用约 ${usage} MB · 数据库 stock-app`),
        el(
          "div",
          {},
          `代码表：${store.instruments.length} 条（${store.instrumentsSource || "未加载"}）`,
        ),
        el("div", {}, `运行环境：${bridgeLabel()}`),
      );
      if (persisted) persistButton.classList.add("hidden");
    } catch {
      status.textContent = "无法读取存储状态";
    }
  }
  void update();

  card.append(
    el("h2", { class: "section-title" }, "存储"),
    status,
    el("div", { class: "form-actions" }, persistButton),
    el(
      "p",
      { class: "muted small" },
      "壳可能清空网站数据；请定期在记录页导出备份（M3 接入）。",
    ),
  );
  return card;
}

function renderAbout(store: AppStore): HTMLElement {
  return sectionCard(
    "关于",
    el("div", { class: "kv-grid" },
      el("div", { class: "kv" }, el("div", { class: "kv-label" }, "版本"), el("div", { class: "kv-value" }, "0.1.0 · M1")),
      el("div", { class: "kv" }, el("div", { class: "kv-label" }, "环境"), el("div", { class: "kv-value" }, bridgeLabel())),
    ),
    el(
      "p",
      { class: "muted small" },
      `数据只存本地 IndexedDB。代码表生成时间：${store.instrumentsGeneratedAt || "未加载"}。`,
    ),
  );
}

function smallButton(
  label: string,
  onClick: () => void,
  extraClass = "",
): HTMLButtonElement {
  return el(
    "button",
    {
      class: `btn btn-small ${extraClass}`,
      type: "button",
      onclick: onClick,
    },
    label,
  );
}
