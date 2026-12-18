import { DEFAULT_TENCENT_SETTINGS, type TencentSettings } from "./types";

export const TENCENT_SETTINGS_KEY = "tencent";
export const TENCENT_MCP_ENDPOINT = "https://docs.qq.com/openapi/mcp";

function cleanText(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed === "" ? undefined : trimmed;
}

export function normalizeTencentSettings(value: unknown): TencentSettings {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return { ...DEFAULT_TENCENT_SETTINGS };
  }
  const record = value as Record<string, unknown>;
  const settings: TencentSettings = { enabled: record.enabled === true };
  const token = cleanText(record.token);
  const fileId = cleanText(record.fileId);
  const tradesSheetId = cleanText(record.tradesSheetId);
  const openingsSheetId = cleanText(record.openingsSheetId);
  const metaSheetId = cleanText(record.metaSheetId);
  if (token) settings.token = token;
  if (fileId) settings.fileId = fileId;
  if (tradesSheetId) settings.tradesSheetId = tradesSheetId;
  if (openingsSheetId) settings.openingsSheetId = openingsSheetId;
  if (metaSheetId) settings.metaSheetId = metaSheetId;
  return settings;
}
