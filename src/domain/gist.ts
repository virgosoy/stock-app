import { DEFAULT_GIST_SETTINGS, type GistSettings } from "./types";

export const GIST_SETTINGS_KEY = "gist";

function cleanText(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed === "" ? undefined : trimmed;
}

export function normalizeGistSettings(value: unknown): GistSettings {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return { ...DEFAULT_GIST_SETTINGS };
  }
  const record = value as Record<string, unknown>;
  const settings: GistSettings = { enabled: record.enabled === true };
  const token = cleanText(record.token);
  const gistId = cleanText(record.gistId);
  if (token) settings.token = token;
  if (gistId) settings.gistId = gistId;
  return settings;
}
