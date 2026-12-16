export function parseNumber(value: unknown): number | null {
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value === "string") {
    const text = value.trim();
    if (!text || text === "-") return null;
    const parsed = Number(text);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

export function toMilli(value: unknown): number | null {
  const parsed = parseNumber(value);
  if (parsed === null) return null;
  return Math.round(parsed * 1000);
}

export function toPpmFromPercent(value: unknown): number | null {
  const parsed = parseNumber(value);
  if (parsed === null) return null;
  return Math.round(parsed * 10_000);
}

export function computeChangePpm(
  changeMilli: number | null,
  prevCloseMilli: number | null,
): number | null {
  if (
    changeMilli === null ||
    prevCloseMilli === null ||
    prevCloseMilli <= 0
  ) {
    return null;
  }
  return Math.round((changeMilli / prevCloseMilli) * 1_000_000);
}
