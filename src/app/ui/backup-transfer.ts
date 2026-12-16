import { clear, el } from "./dom";

export type BackupTransferOutcome = "shared" | "copied" | "manual" | "cancelled";

/**
 * 壳内优先走系统分享面板（可存储到「文件」）；否则回退为复制 JSON 并展示可全选的文本框。
 * 必须在点击事件中同步调用：File 与 canShare/share 都在第一个 await 之前完成。
 */
export async function shareBackup(
  json: string,
  filename: string,
  feedback: HTMLElement,
  fallbackArea: HTMLElement,
): Promise<BackupTransferOutcome> {
  const file = new File([json], filename, { type: "application/json" });
  const nav = navigator as unknown as {
    canShare?: (data?: ShareData) => boolean;
    share?: (data?: ShareData) => Promise<void>;
  };
  let canShareFiles = false;
  if (typeof nav.canShare === "function" && typeof nav.share === "function") {
    try {
      canShareFiles = nav.canShare({ files: [file] });
    } catch {
      canShareFiles = false;
    }
  }
  if (canShareFiles && typeof nav.share === "function") {
    try {
      await nav.share({ files: [file], title: filename });
      feedback.textContent = "已打开分享面板，可存储到「文件」";
      clear(fallbackArea);
      return "shared";
    } catch (error) {
      if (error instanceof Error && error.name === "AbortError") {
        feedback.textContent = "已取消导出";
        return "cancelled";
      }
      // 分享失败时回退到复制/文本框。
    }
  }

  let copied = false;
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(json);
      copied = true;
    }
  } catch {
    copied = false;
  }

  clear(fallbackArea);
  const textarea = el("textarea", {
    class: "input textarea backup-json",
    rows: "8",
    readonly: "readonly",
    "aria-label": "备份 JSON",
  }) as HTMLTextAreaElement;
  textarea.value = json;
  const selectButton = el(
    "button",
    {
      class: "btn btn-small",
      type: "button",
      onclick: () => {
        textarea.focus();
        textarea.select();
      },
    },
    "全选",
  );
  fallbackArea.append(
    el(
      "div",
      { class: "field-hint" },
      copied
        ? "已复制到剪贴板，也可以在下方全选复制："
        : "请从下方文本框全选复制：",
    ),
    textarea,
    el("div", { class: "form-actions" }, selectButton),
  );
  textarea.focus();
  textarea.select();
  feedback.textContent = copied ? "已复制备份 JSON 到剪贴板" : "请手动复制备份 JSON";
  return copied ? "copied" : "manual";
}

export function readFileAsText(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      resolve(typeof reader.result === "string" ? reader.result : "");
    };
    reader.onerror = () => reject(reader.error ?? new Error("读取文件失败"));
    reader.readAsText(file);
  });
}
