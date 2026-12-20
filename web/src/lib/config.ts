// One build for web, Capacitor and Electron: only the API origin changes.
const apiOrigin = (import.meta.env.VITE_API_URL as string | undefined)?.replace(/\/$/, "") ?? "";

export const API_BASE = `${apiOrigin}/api`;

export function wsUrl(ticket: string) {
  const base = apiOrigin || window.location.origin;
  return `${base.replace(/^http/, "ws")}/ws/?ticket=${encodeURIComponent(ticket)}`;
}

export const PRODUCT_NAME = (import.meta.env.VITE_PRODUCT_NAME as string | undefined) || "Konvo";

export function deviceLabel() {
  const w = window as unknown as { Capacitor?: unknown; electron?: unknown };
  if (w.Capacitor) return "mobile";
  if (w.electron || navigator.userAgent.includes("Electron")) return "desktop";
  return "web";
}
