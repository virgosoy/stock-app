import type { AppStore } from "../store";
import type { FeePreset, GistSettings } from "../../domain/types";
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
import { APP_VERSION, buildBackupJson } from "../../domain/backup";
import { readFileAsText, shareBackup } from "../ui/backup-transfer";
import { backupFilename, createImportFlow } from "../ui/backup-import";
import type { TencentSettings } from "../../domain/types";
import type { TencentTableRole } from "../../tencent/client";
import type { MirrorSnapshot } from "../../tencent/sync";
import { TENCENT_TABLES, type TableValidationResult } from "../../tencent/schema";
import { redactSecret } from "../../tencent/errors";
import { formatDateTime } from "../ui/time";
import { BUILD_TIME_MS, detectServiceWorkerStatus } from "../ui/build-info";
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
  page.append(renderBackup(store));
  page.append(renderGist(store));
  page.append(renderTencent(store));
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

function renderBackup(store: AppStore): HTMLElement {
  const card = el("div", { class: "card" });
  const exportFeedback = el("div", { class: "field-hint" });
  const exportFallback = el("div");
  const lastBackupLabel = el(
    "div",
    { class: "field-hint" },
    `最后备份时间：${
      store.lastBackupAt !== null ? formatDateTime(store.lastBackupAt) : "从未备份"
    }`,
  );
  const importFlow = createImportFlow(store);
  const unsubscribe = store.subscribe((scope) => {
    if (!card.isConnected) {
      unsubscribe();
      return;
    }
    if (scope !== "backup") return;
    lastBackupLabel.textContent = `最后备份时间：${
      store.lastBackupAt !== null
        ? formatDateTime(store.lastBackupAt)
        : "从未备份"
    }`;
  });

  async function exportCurrent(): Promise<void> {
    const now = Date.now();
    try {
      const json = buildBackupJson(store.data, store.instruments, now);
      const outcome = await shareBackup(
        json,
        backupFilename(now),
        exportFeedback,
        exportFallback,
      );
      if (outcome !== "cancelled") {
        await store.markBackupDone(now);
      }
    } catch (error) {
      exportFeedback.textContent = `导出失败：${
        error instanceof Error ? error.message : String(error)
      }`;
    }
  }

  const exportButton = el(
    "button",
    { class: "btn btn-primary", type: "button", onclick: () => void exportCurrent() },
    "导出备份",
  );

  const fileInput = el("input", {
    type: "file",
    accept: "application/json,.json",
    class: "hidden",
  }) as HTMLInputElement;
  fileInput.addEventListener("change", () => {
    const file = fileInput.files?.[0];
    fileInput.value = "";
    if (!file) return;
    void readFileAsText(file).then(
      (text) => importFlow.handleText(text),
      (error: unknown) => importFlow.showError(error),
    );
  });

  const pasteInput = el("textarea", {
    class: "input textarea",
    rows: "4",
    placeholder: "粘贴备份 JSON 内容…",
  }) as HTMLTextAreaElement;

  const fileButton = el(
    "button",
    { class: "btn", type: "button", onclick: () => fileInput.click() },
    "选择文件导入",
  );
  const pasteButton = el(
    "button",
    {
      class: "btn",
      type: "button",
      onclick: () => importFlow.handleText(pasteInput.value),
    },
    "解析粘贴内容",
  );

  card.append(
    el("h2", { class: "section-title" }, "备份与恢复"),
    el(
      "div",
      { class: "backup-block" },
      el("div", { class: "field-label" }, "导出"),
      el(
        "div",
        { class: "field-hint" },
        "导出全部本地数据为可读 JSON：金额为元字符串、费率为百分比字符串；不含单位成本、计算列、token 或任何秘密。壳内走系统分享面板（可存储到「文件」），桌面复制 JSON。",
      ),
      exportButton,
      exportFeedback,
      exportFallback,
      lastBackupLabel,
    ),
    el(
      "div",
      { class: "backup-block" },
      el("div", { class: "field-label" }, "导入"),
      el(
        "div",
        { class: "field-hint" },
        "从备份文件或粘贴的 JSON 恢复。会校验应用标识、格式版本与校验和；确认后整体替换当前全部数据。",
      ),
      fileInput,
      fileButton,
      labeled("粘贴备份 JSON", pasteInput),
      pasteButton,
      importFlow.errorEl,
      importFlow.previewEl,
    ),
  );
  return card;
}

function renderGist(store: AppStore): HTMLElement {
  const card = el("div", { class: "card" });
  const importFlow = createImportFlow(store);
  const enabledInput = el("input", {
    type: "checkbox",
    checked: store.gistSettings.enabled,
  }) as HTMLInputElement;
  const tokenInput = el("input", {
    class: "input",
    type: "password",
    autocomplete: "off",
    spellcheck: "false",
    placeholder: "GitHub PAT（需要 gist 权限）",
    value: store.gistSettings.token ?? "",
  }) as HTMLInputElement;
  const gistIdInput = el("input", {
    class: "input",
    type: "text",
    autocomplete: "off",
    spellcheck: "false",
    placeholder: "可留空，首次备份时自动创建私有 Gist",
    value: store.gistSettings.gistId ?? "",
  }) as HTMLInputElement;
  const feedback = el("div", { class: "field-hint" });
  const errorBox = el("div", { class: "form-error hidden" });
  const statusBox = el("div", { class: "gist-status" });
  const restoreFeedback = el("div", { class: "field-hint" });

  function showError(message: string): void {
    errorBox.textContent = message;
    errorBox.classList.remove("hidden");
  }

  function clearError(): void {
    errorBox.textContent = "";
    errorBox.classList.add("hidden");
  }

  function readForm(): GistSettings {
    return {
      enabled: enabledInput.checked,
      token: tokenInput.value,
      gistId: gistIdInput.value,
    };
  }

  function renderStatus(): void {
    clear(statusBox);
    statusBox.append(
      el(
        "div",
        { class: "field-hint" },
        `最后成功时间：${
          store.lastGistBackupAt !== null
            ? formatDateTime(store.lastGistBackupAt)
            : "从未成功备份"
        }`,
      ),
    );
    if (store.gistBusy) {
      statusBox.append(
        el("div", { class: "field-hint" }, "正在推送到 Gist…"),
      );
    }
    if (store.lastGistError) {
      statusBox.append(
        el(
          "div",
          { class: "form-error" },
          `最近失败原因：${store.lastGistError}`,
        ),
      );
    }
    if (store.gistSettings.gistId && !gistIdInput.value) {
      gistIdInput.value = store.gistSettings.gistId;
    }
  }

  const unsubscribe = store.subscribe((scope) => {
    if (!card.isConnected) {
      unsubscribe();
      return;
    }
    if (scope !== "gist") return;
    renderStatus();
  });

  async function saveConfig(): Promise<void> {
    clearError();
    try {
      await store.saveGistSettings(readForm());
      tokenInput.value = store.gistSettings.token ?? "";
      gistIdInput.value = store.gistSettings.gistId ?? "";
      feedback.textContent = "Gist 设置已保存（token 仅存本机）";
    } catch (error) {
      showError(error instanceof Error ? error.message : String(error));
    }
  }

  async function backupNow(): Promise<void> {
    clearError();
    feedback.textContent = "";
    try {
      await store.saveGistSettings(readForm());
    } catch (error) {
      showError(error instanceof Error ? error.message : String(error));
      return;
    }
    if (!store.gistSettings.token) {
      showError("请先填写 GitHub PAT");
      return;
    }
    backupButton.disabled = true;
    feedback.textContent = "正在推送到 Gist…";
    try {
      const ok = await store.backupToGistNow();
      if (ok) {
        feedback.textContent = "已推送到 Gist";
        if (store.gistSettings.gistId) {
          gistIdInput.value = store.gistSettings.gistId;
        }
      } else {
        feedback.textContent = "";
        renderStatus();
      }
    } finally {
      backupButton.disabled = false;
    }
  }

  async function restoreFromGist(): Promise<void> {
    clearError();
    restoreFeedback.textContent = "";
    importFlow.clearError();
    try {
      await store.saveGistSettings(readForm());
    } catch (error) {
      showError(error instanceof Error ? error.message : String(error));
      return;
    }
    restoreButton.disabled = true;
    restoreFeedback.textContent = "正在从 Gist 读取…";
    try {
      const text = await store.fetchGistBackup();
      importFlow.handleText(text);
      restoreFeedback.textContent = "已读取 Gist 备份，请在下方确认恢复。";
    } catch (error) {
      importFlow.showError(error);
      restoreFeedback.textContent = "";
    } finally {
      restoreButton.disabled = false;
    }
  }

  const saveButton = el(
    "button",
    { class: "btn", type: "button", onclick: () => void saveConfig() },
    "保存设置",
  );
  const backupButton = el(
    "button",
    { class: "btn btn-primary", type: "button", onclick: () => void backupNow() },
    "立即备份",
  );
  const restoreButton = el(
    "button",
    { class: "btn", type: "button", onclick: () => void restoreFromGist() },
    "从 Gist 读取并恢复",
  );

  renderStatus();
  card.append(
    el("h2", { class: "section-title" }, "GitHub Gist 自动备份（可选）"),
    el(
      "div",
      { class: "field-hint" },
      "填写 GitHub Personal Access Token（仅需 gist 权限）后，把同一份备份 JSON 推送到私有 Gist。数据变更后 60 秒自动推送；token 只存本地，不进入导出文件、日志或错误提示。",
    ),
    labeled(
      "启用自动备份",
      enabledInput,
      "未启用时仍可用「立即备份」手动推送。",
    ),
    labeled("GitHub PAT（需要 gist 权限）", tokenInput),
    labeled(
      "Gist ID（可选）",
      gistIdInput,
      "留空时首次备份会自动创建私有 Gist，并把新 ID 保存在本机。",
    ),
    el("div", { class: "form-actions" }, saveButton, backupButton),
    feedback,
    errorBox,
    statusBox,
    el(
      "div",
      { class: "backup-block" },
      el("div", { class: "field-label" }, "从 Gist 恢复"),
      el(
        "div",
        { class: "field-hint" },
        "读取 Gist 中的 stock-app-backup.json，复用本地导入的校验、摘要与确认流程；确认后整体替换本机全部数据。",
      ),
      el("div", { class: "form-actions" }, restoreButton),
      restoreFeedback,
      importFlow.errorEl,
      importFlow.previewEl,
    ),
  );
  return card;
}

const TENCENT_ROLE_LABELS: Record<TencentTableRole, string> = {
  trades: "stock_trades",
  openings: "stock_openings",
  meta: "stock_meta",
};

function renderTencent(store: AppStore): HTMLElement {
  const card = el("div", { class: "card" });
  const initial = store.tencentSettings;

  const enabledInput = el("input", {
    type: "checkbox",
    checked: initial.enabled,
  }) as HTMLInputElement;
  const tokenInput = el("input", {
    class: "input",
    type: "password",
    autocomplete: "off",
    spellcheck: "false",
    placeholder: "腾讯文档 MCP token",
    value: initial.token ?? "",
  }) as HTMLInputElement;
  const fileIdInput = el("input", {
    class: "input",
    type: "text",
    autocomplete: "off",
    spellcheck: "false",
    placeholder: "智能表格文档 ID（fileId）",
    value: initial.fileId ?? "",
  }) as HTMLInputElement;
  const sheetInputs: Record<TencentTableRole, HTMLInputElement> = {
    trades: el("input", {
      class: "input",
      type: "text",
      autocomplete: "off",
      spellcheck: "false",
      placeholder: "stock_trades 表 ID",
      value: initial.tradesSheetId ?? "",
    }) as HTMLInputElement,
    openings: el("input", {
      class: "input",
      type: "text",
      autocomplete: "off",
      spellcheck: "false",
      placeholder: "stock_openings 表 ID",
      value: initial.openingsSheetId ?? "",
    }) as HTMLInputElement,
    meta: el("input", {
      class: "input",
      type: "text",
      autocomplete: "off",
      spellcheck: "false",
      placeholder: "stock_meta 表 ID",
      value: initial.metaSheetId ?? "",
    }) as HTMLInputElement,
  };

  const feedback = el("div", { class: "field-hint" });
  const errorBox = el("div", { class: "form-error hidden" });
  const resultBox = el("div", { class: "tencent-result" });

  function showError(message: string): void {
    errorBox.textContent = message;
    errorBox.classList.remove("hidden");
  }

  function clearError(): void {
    errorBox.textContent = "";
    errorBox.classList.add("hidden");
  }

  function describeError(error: unknown): string {
    const raw = error instanceof Error ? error.message : String(error);
    const token = tokenInput.value.trim() || store.tencentSettings.token || "";
    const clean = redactSecret(raw, token).trim();
    return clean || "操作失败";
  }

  function readForm(): TencentSettings {
    return {
      enabled: enabledInput.checked,
      token: tokenInput.value,
      fileId: fileIdInput.value,
      tradesSheetId: sheetInputs.trades.value,
      openingsSheetId: sheetInputs.openings.value,
      metaSheetId: sheetInputs.meta.value,
    };
  }

  function syncInputs(): void {
    const settings = store.tencentSettings;
    enabledInput.checked = settings.enabled;
    tokenInput.value = settings.token ?? "";
    fileIdInput.value = settings.fileId ?? "";
    sheetInputs.trades.value = settings.tradesSheetId ?? "";
    sheetInputs.openings.value = settings.openingsSheetId ?? "";
    sheetInputs.meta.value = settings.metaSheetId ?? "";
  }

  async function saveConfig(): Promise<boolean> {
    clearError();
    try {
      await store.saveTencentSettings(readForm());
      syncInputs();
      feedback.textContent = "腾讯文档设置已保存（token 仅存本机）";
      return true;
    } catch (error) {
      showError(describeError(error));
      return false;
    }
  }

  const actionButtons: HTMLButtonElement[] = [];
  function setBusy(busy: boolean): void {
    for (const item of actionButtons) item.disabled = busy;
  }

  async function runAction(action: () => Promise<void>): Promise<void> {
    clearError();
    feedback.textContent = "";
    const saved = await saveConfig();
    if (!saved) return;
    setBusy(true);
    try {
      await action();
    } catch (error) {
      showError(describeError(error));
    } finally {
      setBusy(false);
    }
  }

  function renderValidation(results: Record<TencentTableRole, TableValidationResult>): void {
    const list = el("div", { class: "list" });
    for (const role of ["trades", "openings", "meta"] as const) {
      const result = results[role];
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
              el("span", {}, TENCENT_ROLE_LABELS[role]),
              badge(result.ok ? "字段通过" : "需检查", "badge"),
            ),
            result.issues.length > 0
              ? el(
                  "div",
                  { class: "row-sub" },
                  result.issues.join("；"),
                )
              : null,
          ),
        ),
      );
    }
    resultBox.append(list);
  }

  async function testConnection(): Promise<void> {
    await runAction(async () => {
      feedback.textContent = "正在连接腾讯文档 MCP…";
      const info = await store.testTencentConnection();
      clear(resultBox);
      resultBox.append(
        el(
          "div",
          { class: "field-label" },
          `连接成功：代际 ${info.era}${info.version ? `（${info.version}）` : ""}`,
        ),
        el(
          "div",
          { class: "field-hint" },
          `发现 ${info.tools.length} 个智能表格工具：`,
        ),
      );
      const list = el("div", { class: "list" });
      for (const tool of info.tools) {
        list.append(
          el(
            "div",
            { class: "list-row" },
            el("div", { class: "row-main" }, el("div", { class: "row-title" }, tool)),
          ),
        );
      }
      resultBox.append(list);
      feedback.textContent = "测试连接成功";
    });
  }

  async function discoverTables(): Promise<void> {
    if (
      !window.confirm(
        "将在文档中查找 stock_trades / stock_openings / stock_meta；缺失的表会直接创建（列需在腾讯文档 UI 手工创建后用「校验字段」检查）。继续？",
      )
    ) {
      return;
    }
    await runAction(async () => {
      feedback.textContent = "正在发现 / 创建三张表…";
      const result = await store.discoverTencentTables();
      syncInputs();
      clear(resultBox);
      resultBox.append(
        el(
          "div",
          { class: "field-label" },
          result.created.length > 0
            ? `已创建表：${result.created.join("、")}`
            : "三张表均已存在",
        ),
      );
      const tableList = el("div", { class: "list" });
      for (const role of ["trades", "openings", "meta"] as const) {
        const table = result.tables[role];
        tableList.append(
          el(
            "div",
            { class: "list-row" },
            el(
              "div",
              { class: "row-main" },
              el(
                "div",
                { class: "row-title" },
                el("span", {}, table.title),
                result.created.includes(table.title) ? badge("新建", "badge") : null,
              ),
              el("div", { class: "row-sub" }, `sheet_id：${table.sheetId}`),
            ),
          ),
        );
      }
      resultBox.append(tableList);
      renderValidation(result.fields);
      const fieldIssues = Object.entries(result.fields).some(
        ([, validation]) => !validation.ok,
      );
      if (fieldIssues) {
        resultBox.append(
          el(
            "div",
            { class: "field-hint" },
            "请按上方「查看目标表结构」在腾讯文档 UI 手工建列：金额列为人民币（price 3 位小数、其余金额 2 位）；费率为 ppm 数字列 + 百分比文本展示列（不使用百分比类型）；日期用日期时间；deleted 用复选框。建好后点「校验字段」。",
          ),
        );
      }
      feedback.textContent = fieldIssues
        ? "表已就绪，但列结构需补全后校验"
        : "三张表已就绪，字段校验通过";
    });
  }

  async function validateFields(): Promise<void> {
    await runAction(async () => {
      feedback.textContent = "正在校验字段…";
      const results = await store.validateTencentFields();
      clear(resultBox);
      resultBox.append(el("div", { class: "field-label" }, "字段校验结果"));
      renderValidation(results);
      const ok = Object.values(results).every((item) => item.ok);
      feedback.textContent = ok ? "字段校验通过" : "字段校验存在问题，请查看详情";
    });
  }

  async function runProbe(): Promise<void> {
    await runAction(async () => {
      feedback.textContent = "正在写入探针并读回…";
      const result = await store.runTencentProbe();
      clear(resultBox);
      const format = (value: number | null, decimals: number): string =>
        value === null ? "缺失" : value.toFixed(decimals);
      const cleanupText =
        result.cleanup === "soft-deleted"
          ? "探针行已标记删除（deleted = true）"
          : `探针行保留${result.cleanupNote ? `（${result.cleanupNote}）` : ""}`;
      resultBox.append(
        el("div", { class: "field-label" }, "探针验证结果"),
        el(
          "div",
          { class: "kv-grid" },
          el(
            "div",
            { class: "kv" },
            el("div", { class: "kv-label" }, "price（3 位小数）"),
            el(
              "div",
              { class: "kv-value" },
              `写入 ${result.written.price.toFixed(3)} · 读回 ${format(result.readBack.price, 3)}`,
            ),
          ),
          el(
            "div",
            { class: "kv" },
            el("div", { class: "kv-label" }, "min_commission（2 位小数）"),
            el(
              "div",
              { class: "kv-value" },
              `写入 ${result.written.min_commission.toFixed(2)} · 读回 ${format(result.readBack.min_commission, 2)}`,
            ),
          ),
          el(
            "div",
            { class: "kv" },
            el("div", { class: "kv-label" }, "commission_ppm（整数）"),
            el(
              "div",
              { class: "kv-value" },
              `写入 ${result.written.commission_ppm} · 读回 ${format(result.readBack.commission_ppm, 0)}`,
            ),
          ),
        ),
        el("div", { class: "field-hint" }, cleanupText),
      );
      feedback.textContent = "探针验证通过：写入与读回一致";
    });
  }

  const syncStatus = el("div", { class: "tencent-sync-status" });
  const restoreBox = el("div");

  function renderSyncStatus(): void {
    clear(syncStatus);
    const counts = store.tencentPendingCounts();
    syncStatus.append(
      el(
        "div",
        { class: "field-hint" },
        `最后同步时间：${
          store.lastTencentSyncAt !== null
            ? formatDateTime(store.lastTencentSyncAt)
            : "从未同步"
        }`,
      ),
      el(
        "div",
        { class: "field-hint" },
        `待同步：交易 ${counts.trades} 笔 · 期初持仓 ${counts.openings} 条 · 待软删除 ${counts.deletes} 条`,
      ),
    );
    if (store.tencentBusy) {
      syncStatus.append(el("div", { class: "field-hint" }, "正在同步到腾讯文档…"));
    } else if (store.lastTencentSyncCounts) {
      const last = store.lastTencentSyncCounts;
      syncStatus.append(
        el(
          "div",
          { class: "field-hint" },
          `最近一次同步：交易 ${last.trades} 笔 · 期初持仓 ${last.openings} 条 · 软删除 ${last.deleted} 条`,
        ),
      );
    }
    if (store.lastTencentError) {
      syncStatus.append(
        el(
          "div",
          { class: "form-error" },
          `最近失败原因：${store.lastTencentError}`,
        ),
      );
    }
  }
  renderSyncStatus();
  const unsubscribeSync = store.subscribe((scope) => {
    if (!card.isConnected) {
      unsubscribeSync();
      return;
    }
    if (scope !== "tencent") return;
    renderSyncStatus();
  });

  async function syncNow(): Promise<void> {
    await runAction(async () => {
      feedback.textContent = "正在同步到腾讯文档…";
      const ok = await store.syncTencentNow();
      renderSyncStatus();
      if (!ok) {
        feedback.textContent = "";
        throw new Error(store.lastTencentError || "同步失败");
      }
      const counts = store.lastTencentSyncCounts;
      const work = counts ? counts.trades + counts.openings + counts.deleted : 0;
      feedback.textContent =
        counts && work > 0
          ? `同步完成：交易 ${counts.trades} 笔 · 期初持仓 ${counts.openings} 条 · 软删除 ${counts.deleted} 条`
          : "同步完成：没有待同步的变更";
    });
  }

  function renderRestorePreview(snapshot: MirrorSnapshot): void {
    clear(restoreBox);
    const earliest = snapshot.trades.reduce<number | null>(
      (min, trade) => (min === null || trade.tradedAt < min ? trade.tradedAt : min),
      null,
    );
    const latest = snapshot.trades.reduce<number | null>(
      (max, trade) => (max === null || trade.tradedAt > max ? trade.tradedAt : max),
      null,
    );
    const dateRange =
      earliest !== null && latest !== null
        ? `${formatDateTime(earliest)} – ${formatDateTime(latest)}`
        : "无交易";

    const backupAt = Date.now();
    const backupJson = buildBackupJson(store.data, store.instruments, backupAt);
    const backupFeedback = el("div", { class: "field-hint" });
    const backupFallback = el("div");
    const saveCurrentButton = el(
      "button",
      {
        class: "btn btn-small",
        type: "button",
        onclick: async () => {
          const outcome = await shareBackup(
            backupJson,
            backupFilename(backupAt),
            backupFeedback,
            backupFallback,
          );
          if (outcome !== "cancelled") {
            await store.markBackupDone(backupAt);
          }
        },
      },
      "复制/分享当前数据备份",
    );

    const warningBanner =
      snapshot.warningTotal > 0
        ? el(
            "div",
            { class: "banner banner-warn" },
            el(
              "div",
              {},
              `价格精度警告 ${snapshot.warningTotal} 条（不阻塞恢复${
                snapshot.warningTotal > snapshot.warnings.length
                  ? `，仅列出前 ${snapshot.warnings.length} 条`
                  : ""
              }）：`,
            ),
            ...snapshot.warnings.map((warning) =>
              el("div", { class: "banner-detail" }, warning),
            ),
          )
        : null;

    const restoreError = el("div", { class: "form-error hidden" });
    const confirmButton = el(
      "button",
      {
        class: "btn btn-danger",
        type: "button",
        onclick: async () => {
          confirmButton.disabled = true;
          restoreError.classList.add("hidden");
          try {
            await store.applyTencentMirrorSnapshot(snapshot);
            location.reload();
          } catch (error) {
            confirmButton.disabled = false;
            restoreError.textContent = `恢复失败：${
              error instanceof Error ? error.message : String(error)
            }`;
            restoreError.classList.remove("hidden");
          }
        },
      },
      "确认从镜像恢复",
    );
    const cancelButton = el(
      "button",
      {
        class: "btn",
        type: "button",
        onclick: () => {
          confirmPanel.classList.add("hidden");
          startButton.disabled = false;
        },
      },
      "取消",
    );
    const confirmPanel = el(
      "div",
      { class: "backup-confirm hidden" },
      el(
        "div",
        {},
        "将用镜像中的数据整体替换本机全部交易与期初持仓（自选、费用预设、轮询与腾讯文档配置保留）。镜像中被软删除的行不会恢复。文档内手改不会被导回；恢复后这些记录来自镜像当前内容。此操作不可撤销。",
      ),
      restoreError,
      el("div", { class: "form-actions" }, confirmButton, cancelButton),
    );
    const startButton = el(
      "button",
      {
        class: "btn btn-primary",
        type: "button",
        onclick: () => {
          confirmPanel.classList.remove("hidden");
          startButton.disabled = true;
          confirmPanel.scrollIntoView({ block: "nearest" });
        },
      },
      "下一步：确认恢复",
    );

    restoreBox.append(
      el(
        "div",
        { class: "backup-preview" },
        el("h3", { class: "section-title" }, "镜像恢复摘要"),
        el(
          "div",
          { class: "kv-grid" },
          el(
            "div",
            { class: "kv" },
            el("div", { class: "kv-label" }, "交易"),
            el("div", { class: "kv-value" }, `${snapshot.trades.length} 笔`),
          ),
          el(
            "div",
            { class: "kv" },
            el("div", { class: "kv-label" }, "期初持仓"),
            el(
              "div",
              { class: "kv-value" },
              `${snapshot.openingPositions.length} 条`,
            ),
          ),
          el(
            "div",
            { class: "kv" },
            el("div", { class: "kv-label" }, "交易日期范围"),
            el("div", { class: "kv-value" }, dateRange),
          ),
          el(
            "div",
            { class: "kv" },
            el("div", { class: "kv-label" }, "读取时间"),
            el("div", { class: "kv-value" }, formatDateTime(snapshot.fetchedAt)),
          ),
        ),
      ),
      ...(warningBanner ? [warningBanner] : []),
      el(
        "div",
        { class: "backup-pre" },
        el("div", { class: "field-label" }, "先保存当前数据（预恢复备份）"),
        el(
          "div",
          { class: "field-hint" },
          "替换前已准备当前数据的预恢复备份，请点击下方按钮复制或分享保存，以便需要时回滚。",
        ),
        el("div", { class: "form-actions" }, saveCurrentButton),
        backupFeedback,
        backupFallback,
      ),
      el("div", { class: "form-actions" }, startButton),
      confirmPanel,
    );
  }

  async function restoreFromMirror(): Promise<void> {
    clear(restoreBox);
    await runAction(async () => {
      feedback.textContent = "正在分页读取镜像数据…";
      const snapshot = await store.loadTencentMirrorSnapshot();
      renderSyncStatus();
      feedback.textContent = `已读取镜像：交易 ${snapshot.trades.length} 笔，期初持仓 ${snapshot.openingPositions.length} 条`;
      renderRestorePreview(snapshot);
    });
  }

  const restoreButton = el(
    "button",
    { class: "btn", type: "button", onclick: () => void restoreFromMirror() },
    "从镜像恢复",
  );

  const saveButton = el(
    "button",
    { class: "btn", type: "button", onclick: () => void saveConfig() },
    "保存设置",
  );
  const testButton = el(
    "button",
    { class: "btn", type: "button", onclick: () => void testConnection() },
    "测试连接",
  );
  const discoverButton = el(
    "button",
    { class: "btn btn-primary", type: "button", onclick: () => void discoverTables() },
    "发现 / 创建三张表",
  );
  const validateButton = el(
    "button",
    { class: "btn", type: "button", onclick: () => void validateFields() },
    "校验字段",
  );
  const probeButton = el(
    "button",
    { class: "btn", type: "button", onclick: () => void runProbe() },
    "探针验证",
  );
  const syncNowButton = el(
    "button",
    { class: "btn btn-primary", type: "button", onclick: () => void syncNow() },
    "立即同步",
  );
  actionButtons.push(
    saveButton,
    testButton,
    discoverButton,
    validateButton,
    probeButton,
    syncNowButton,
    restoreButton,
  );

  const tableSpecSummary = [
    TENCENT_TABLES.trades,
    TENCENT_TABLES.openings,
    TENCENT_TABLES.meta,
  ]
    .map(
      (table) =>
        `${table.name}：${table.fields
          .filter((field) => !field.computed)
          .map((field) => {
            if (field.type === "currency") return `${field.title}（人民币 ${field.decimals} 位）`;
            return `${field.title}（${field.type === "dateTime" ? "日期" : field.type === "checkbox" ? "复选框" : field.type === "number" ? "数字" : "文本"}）`;
          })
          .join("、")}`,
    )
    .join("\n");

  card.append(
    el("h2", { class: "section-title" }, "腾讯文档智能表格镜像（HTTP MCP）"),
    el(
      "div",
      { class: "field-hint" },
      "配置腾讯文档 MCP token 与智能表格文档 ID，把本地数据单向镜像到智能表格。token 只存本机，不进入导出文件、日志、错误提示或页面源码。桌面浏览器因 CORS 限制无法直连，请在 iOS 壳内使用。金额列为原生人民币；费率以 ppm 数字列为权威、文本百分比列仅展示。",
    ),
    labeled("启用镜像", enabledInput),
    labeled(
      "腾讯文档 MCP token",
      tokenInput,
      "来自腾讯文档 MCP 配置（需要超级会员）；只存本机。",
    ),
    labeled(
      "智能表格文档 ID（fileId）",
      fileIdInput,
      "文档 URL 或分享链接中的文档 ID。",
    ),
    labeled("stock_trades 表 ID", sheetInputs.trades),
    labeled("stock_openings 表 ID", sheetInputs.openings),
    labeled("stock_meta 表 ID", sheetInputs.meta),
    el(
      "details",
      {},
      el("summary", {}, "查看目标表结构（字段标题与类型）"),
      el("pre", { class: "tencent-spec" }, tableSpecSummary),
    ),
    el(
      "div",
      { class: "form-actions" },
      saveButton,
      testButton,
      discoverButton,
      validateButton,
      probeButton,
      syncNowButton,
      restoreButton,
    ),
    feedback,
    errorBox,
    resultBox,
    syncStatus,
    restoreBox,
    el(
      "p",
      { class: "muted small" },
      "单向只读：文档内手改不会被导回，下一次同步会覆盖对应行（按记录 ID 更新，不产生重复行）；删除只做软删除（deleted = true），不物理删除。金额列为原生人民币，费率以 ppm 数字列为权威；计算列只用于展示，恢复时按原始字段重算。数据变更后 60 秒自动同步，也可点「立即同步」。首次使用建议依次执行：测试连接 → 发现 / 创建三张表 → 校验字段 → 探针验证 → 立即同步。",
    ),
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
      "壳可能清空网站数据；请定期在上方「备份与恢复」导出备份。",
    ),
  );
  return card;
}

function renderAbout(store: AppStore): HTMLElement {
  const buildTime = Number.isFinite(BUILD_TIME_MS)
    ? formatDateTime(BUILD_TIME_MS)
    : "未知";
  const serviceWorkerStatus = el("div", { class: "kv-value" }, "检测中…");
  void detectServiceWorkerStatus().then((status) => {
    serviceWorkerStatus.textContent = status;
  });
  return sectionCard(
    "关于",
    el(
      "div",
      { class: "kv-grid" },
      el("div", { class: "kv" }, el("div", { class: "kv-label" }, "版本"), el("div", { class: "kv-value" }, APP_VERSION)),
      el("div", { class: "kv" }, el("div", { class: "kv-label" }, "构建时间"), el("div", { class: "kv-value" }, buildTime)),
      el("div", { class: "kv" }, el("div", { class: "kv-label" }, "环境"), el("div", { class: "kv-value" }, bridgeLabel())),
      el("div", { class: "kv" }, el("div", { class: "kv-label" }, "Service Worker"), serviceWorkerStatus),
    ),
    el(
      "p",
      { class: "muted small" },
      `数据只存本地 IndexedDB。代码表生成时间：${store.instrumentsGeneratedAt || "未加载"}。`,
    ),
    el(
      "p",
      { class: "muted small" },
      el(
        "a",
        {
          href: "https://github.com/virgosoy/stock-app/blob/master/GLOSSARY.md",
          target: "_blank",
          rel: "noopener noreferrer",
        },
        "领域语言 GLOSSARY",
      ),
      " · ",
      el(
        "a",
        {
          href: "https://github.com/virgosoy/stock-app/tree/master/docs/adr",
          target: "_blank",
          rel: "noopener noreferrer",
        },
        "架构决策 ADR",
      ),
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
