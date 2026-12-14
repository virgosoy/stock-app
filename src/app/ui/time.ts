const TZ = "Asia/Shanghai";
const INTL: Intl.DateTimeFormatOptions = {
  timeZone: TZ,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hour12: false,
};

export function formatDateTime(ms: number): string {
  return new Intl.DateTimeFormat("sv-SE", INTL)
    .format(new Date(ms))
    .replace(" ", " ");
}

export function formatDate(ms: number): string {
  return formatDateTime(ms).slice(0, 10);
}

export function formatTime(ms: number): string {
  return formatDateTime(ms).slice(11, 19);
}

export function toDateTimeLocal(ms: number): string {
  return formatDateTime(ms).slice(0, 16).replace(" ", "T");
}

export function fromDateTimeLocal(value: string): number {
  const text = value.trim();
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/.test(text)) {
    throw new Error("时间格式不正确");
  }
  const withSeconds = text.length === 16 ? `${text}:00` : text;
  const ms = new Date(`${withSeconds}+08:00`).getTime();
  if (!Number.isFinite(ms)) throw new Error("时间格式不正确");
  return ms;
}

export function nowMs(): number {
  return Date.now();
}
