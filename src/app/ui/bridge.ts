export function hasNativeBridge(): boolean {
  const webkit = (window as unknown as {
    webkit?: { messageHandlers?: { native?: unknown } };
  }).webkit;
  return Boolean(webkit?.messageHandlers?.native);
}

export function bridgeLabel(): string {
  return hasNativeBridge() ? "壳内" : "桌面";
}
