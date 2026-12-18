import type { AppStore } from "../store";
import {
  buildBackupJson,
  parseBackupJson,
  type ParsedBackup,
} from "../../domain/backup";
import { append, clear, el } from "./dom";
import { formatDateTime } from "./time";
import { shareBackup } from "./backup-transfer";

export function backupFilename(ms: number): string {
  const stamp = formatDateTime(ms).replace(/[-: ]/g, "");
  return `stock-app-backup-${stamp}.json`;
}

function kvCell(label: string, value: string): HTMLElement {
  return el(
    "div",
    { class: "kv" },
    el("div", { class: "kv-label" }, label),
    el("div", { class: "kv-value" }, value),
  );
}

export interface ImportFlow {
  errorEl: HTMLElement;
  previewEl: HTMLElement;
  handleText(text: string): void;
  showError(error: unknown): void;
  clearError(): void;
}

/**
 * 本地导入与 Gist 恢复共用的校验、摘要、预恢复备份与确认流程。
 * 调用前需先由调用方检查/展示错误；解析失败时错误写入 errorEl。
 */
export function createImportFlow(store: AppStore): ImportFlow {
  const errorEl = el("div", { class: "form-error hidden" });
  const previewEl = el("div");

  function showError(error: unknown): void {
    errorEl.textContent =
      error instanceof Error ? error.message : String(error);
    errorEl.classList.remove("hidden");
  }

  function clearError(): void {
    errorEl.textContent = "";
    errorEl.classList.add("hidden");
  }

  function renderPreview(parsed: ParsedBackup): void {
    // 替换前先为当前数据生成一份预恢复备份，供用户复制或分享。
    const currentBackupAt = Date.now();
    const currentBackupJson = buildBackupJson(
      store.data,
      store.instruments,
      currentBackupAt,
    );
    const currentBackupFeedback = el("div", { class: "field-hint" });
    const currentBackupFallback = el("div");
    const saveCurrentButton = el(
      "button",
      {
        class: "btn btn-small",
        type: "button",
        onclick: async () => {
          const outcome = await shareBackup(
            currentBackupJson,
            backupFilename(currentBackupAt),
            currentBackupFeedback,
            currentBackupFallback,
          );
          if (outcome !== "cancelled") {
            await store.markBackupDone(currentBackupAt);
          }
        },
      },
      "复制/分享当前数据备份",
    );

    const { summary } = parsed;
    const dateRange =
      summary.earliestTradeAt !== null && summary.latestTradeAt !== null
        ? `${formatDateTime(summary.earliestTradeAt)} – ${formatDateTime(summary.latestTradeAt)}`
        : "无交易";
    const warningBanner =
      parsed.warningTotal > 0
        ? el(
            "div",
            { class: "banner banner-warn" },
            el(
              "div",
              {},
              `价格精度警告 ${parsed.warningTotal} 条（不阻塞恢复${
                parsed.warningTotal > parsed.warnings.length
                  ? `，仅列出前 ${parsed.warnings.length} 条`
                  : ""
              }）：`,
            ),
            ...parsed.warnings.map((warning) =>
              el("div", { class: "banner-detail" }, warning),
            ),
          )
        : null;

    const restoreError = el("div", { class: "form-error hidden" });
    const restoreButton = el(
      "button",
      {
        class: "btn btn-danger",
        type: "button",
        onclick: async () => {
          restoreButton.disabled = true;
          restoreError.classList.add("hidden");
          try {
            await store.restoreBackup(parsed.data);
            location.reload();
          } catch (error) {
            restoreButton.disabled = false;
            restoreError.textContent = `恢复失败：${
              error instanceof Error ? error.message : String(error)
            }`;
            restoreError.classList.remove("hidden");
          }
        },
      },
      "确认替换全部数据",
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
        "将用此备份整体替换本机全部数据（交易、期初持仓、自选、费用预设、轮询设置），并清除本机的 Gist / 腾讯文档配置与镜像映射（token 不在备份中）。此操作不可撤销。",
      ),
      restoreError,
      el("div", { class: "form-actions" }, restoreButton, cancelButton),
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

    append(previewEl, [
      el(
        "div",
        { class: "backup-preview" },
        el("h3", { class: "section-title" }, "备份摘要"),
        el(
          "div",
          { class: "kv-grid" },
          kvCell("交易", `${summary.trades} 笔`),
          kvCell("期初持仓", `${summary.openingPositions} 条`),
          kvCell("自选", `${summary.watchlist} 只`),
          kvCell("费用预设", `${summary.feePresets} 条`),
          kvCell("交易日期范围", dateRange),
          kvCell(
            "导出时间",
            summary.exportedAt ? formatDateTime(summary.exportedAt) : "未提供",
          ),
        ),
      ),
      warningBanner,
      el(
        "div",
        { class: "backup-pre" },
        el("div", { class: "field-label" }, "先保存当前数据（预恢复备份）"),
        el(
          "div",
          { class: "field-hint" },
          "替换前已生成当前数据的预恢复备份。建议先复制或分享保存，以便需要时回滚。",
        ),
        el("div", { class: "form-actions" }, saveCurrentButton),
        currentBackupFeedback,
        currentBackupFallback,
      ),
      el("div", { class: "form-actions" }, startButton),
      confirmPanel,
    ]);
  }

  function handleText(text: string): void {
    clearError();
    clear(previewEl);
    if (!text.trim()) {
      showError("没有可导入的内容");
      return;
    }
    let parsed: ParsedBackup;
    try {
      parsed = parseBackupJson(text, store.instruments);
    } catch (error) {
      showError(error);
      return;
    }
    renderPreview(parsed);
  }

  return { errorEl, previewEl, handleText, showError, clearError };
}
