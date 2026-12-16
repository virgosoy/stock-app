export interface NativeBridge {
  postMessage(message: { action: string; payload?: unknown }): Promise<unknown>;
}

export function getNativeBridge(): NativeBridge | null {
  if (typeof window === "undefined") return null;
  const webkit = (window as unknown as {
    webkit?: { messageHandlers?: { native?: unknown } };
  }).webkit;
  const native = webkit?.messageHandlers?.native;
  if (
    !native ||
    typeof (native as { postMessage?: unknown }).postMessage !== "function"
  ) {
    return null;
  }
  return native as NativeBridge;
}

export function hasNativeBridge(): boolean {
  return getNativeBridge() !== null;
}

export function bridgeLabel(): string {
  return hasNativeBridge() ? "壳内" : "桌面";
}
