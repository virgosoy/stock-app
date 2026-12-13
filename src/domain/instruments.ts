import type { Instrument, InstrumentKind } from "./types";

export function priceDecimalsFor(kind: InstrumentKind): 2 | 3 {
  return kind === "etf" ? 3 : 2;
}

export function isTradeable(kind: InstrumentKind): boolean {
  return kind === "stock" || kind === "etf";
}

export function normalizeQuery(query: string): string {
  return query.trim().toLowerCase().replace(/\s+/g, "");
}

export function searchInstruments(
  instruments: Instrument[],
  query: string,
  limit = 20,
): Instrument[] {
  const q = normalizeQuery(query);
  if (!q) return [];
  const scored: Array<{ instrument: Instrument; score: number }> = [];

  for (const instrument of instruments) {
    const code = instrument.code.toLowerCase();
    const name = instrument.name.toLowerCase();
    const pinyin = instrument.pinyin.toLowerCase();
    const initials = instrument.pinyinInitials.toLowerCase();
    let score = 0;

    if (code === q) score = 1000;
    else if (code.startsWith(q)) score = 900 - (code.length - q.length);
    else if (name === q) score = 800;
    else if (name.startsWith(q)) score = 700;
    else if (name.includes(q)) score = 600;
    else if (pinyin === q) score = 500;
    else if (initials === q) score = 460;
    else if (pinyin.startsWith(q)) score = 400;
    else if (initials.startsWith(q)) score = 360;
    else if (pinyin.includes(q)) score = 300;

    if (score > 0) scored.push({ instrument, score });
  }

  scored.sort(
    (a, b) =>
      b.score - a.score ||
      a.instrument.code.localeCompare(b.instrument.code),
  );
  return scored.slice(0, limit).map((entry) => entry.instrument);
}

export function formatInstrumentLabel(instrument: Instrument): string {
  return `${instrument.name} ${instrument.code}`;
}
