import { API_BASE } from "./config";
import { tokenStore } from "./storage";

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

let onUnauthorized: () => void = () => {};
export function setUnauthorizedHandler(fn: () => void) { onUnauthorized = fn; }

function errorText(data: unknown): string {
  if (!data) return "Something went wrong.";
  if (typeof data === "string") return data;
  if (Array.isArray(data)) return errorText(data[0]);
  if (typeof data === "object") {
    const d = data as Record<string, unknown>;
    if (d.detail) return errorText(d.detail);
    const first = Object.values(d)[0];
    return errorText(first);
  }
  return String(data);
}

export async function api<T = unknown>(path: string, init: RequestInit & { json?: unknown } = {}): Promise<T> {
  const headers = new Headers(init.headers);
  const token = tokenStore.get();
  if (token) headers.set("Authorization", `Bearer ${token}`);
  let body = init.body;
  if (init.json !== undefined) {
    headers.set("Content-Type", "application/json");
    body = JSON.stringify(init.json);
  }
  const res = await fetch(`${API_BASE}${path}`, { ...init, headers, body });
  if (res.status === 401 && token) onUnauthorized();
  if (res.status === 204) return undefined as T;
  const ct = res.headers.get("content-type") ?? "";
  const data = ct.includes("application/json") ? await res.json() : await res.text();
  if (!res.ok) throw new ApiError(res.status, errorText(data));
  return data as T;
}

/** Files need the bearer token, so they are fetched and shown as blob URLs. */
const blobCache = new Map<string, Promise<string>>();
export function fileBlobUrl(path: string): Promise<string> {
  let p = blobCache.get(path);
  if (!p) {
    const token = tokenStore.get();
    p = fetch(`${API_BASE}${path}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} })
      .then((r) => {
        if (!r.ok) throw new ApiError(r.status, "File unavailable");
        return r.blob();
      })
      .then((b) => URL.createObjectURL(b));
    p.catch(() => blobCache.delete(path));
    blobCache.set(path, p);
  }
  return p;
}
