export const BUILD_TIME_MS: number = Date.parse(__BUILD_TIME__);

export async function detectServiceWorkerStatus(): Promise<string> {
  if (!("serviceWorker" in navigator)) {
    return "未注册（浏览器不支持）";
  }
  try {
    const baseScope = new URL(import.meta.env.BASE_URL, location.origin).href;
    const registrations = await navigator.serviceWorker.getRegistrations();
    const scoped = registrations.filter((item) => item.scope.startsWith(baseScope));
    return scoped.length === 0 ? "未注册" : `已注册 ${scoped.length} 个`;
  } catch {
    return "无法检测";
  }
}
