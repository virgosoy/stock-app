export type Route =
  | { name: "positions" }
  | { name: "records" }
  | { name: "settings" }
  | { name: "search" }
  | { name: "instrument"; id: string }
  | { name: "trade"; id?: string; instrumentId?: string }
  | { name: "opening"; instrumentId: string };

export function parseRoute(hash: string): Route {
  const raw = hash.replace(/^#/, "") || "/positions";
  const [path, query = ""] = raw.split("?");
  const parts = path.split("/").filter(Boolean);
  const params = new URLSearchParams(query);

  if (parts[0] === "records") return { name: "records" };
  if (parts[0] === "settings") return { name: "settings" };
  if (parts[0] === "search") return { name: "search" };
  if (parts[0] === "instrument" && parts[1]) {
    return { name: "instrument", id: parts[1] };
  }
  if (parts[0] === "trade") {
    if (parts[1] === "new") {
      return {
        name: "trade",
        instrumentId: params.get("instrument") ?? undefined,
      };
    }
    if (parts[1]) return { name: "trade", id: parts[1] };
    return { name: "trade" };
  }
  if (parts[0] === "opening" && parts[1]) {
    return { name: "opening", instrumentId: parts[1] };
  }
  return { name: "positions" };
}

export function navigate(hash: string): void {
  if (location.hash === hash) {
    window.dispatchEvent(new HashChangeEvent("hashchange"));
    return;
  }
  location.hash = hash;
}

export function goBack(fallback = "#/positions"): void {
  if (history.length > 1) history.back();
  else navigate(fallback);
}
