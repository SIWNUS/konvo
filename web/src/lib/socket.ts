import { api } from "./api";
import { wsUrl } from "./config";

type Handler = (data: any) => void; // eslint-disable-line @typescript-eslint/no-explicit-any

/**
 * One socket per device. Reconnects with backoff, gets a fresh one-time
 * ticket each time, and pings so the server keeps us "online".
 */
export class Realtime {
  private ws: WebSocket | null = null;
  private handlers = new Map<string, Set<Handler>>();
  private retry = 0;
  private stopped = false;
  private pingTimer: number | undefined;
  private retryTimer: number | undefined;
  status: "connecting" | "open" | "closed" = "closed";

  on(event: string, fn: Handler) {
    if (!this.handlers.has(event)) this.handlers.set(event, new Set());
    this.handlers.get(event)!.add(fn);
    return () => this.handlers.get(event)?.delete(fn);
  }

  private emit(event: string, data: unknown) {
    this.handlers.get(event)?.forEach((fn) => fn(data));
    this.handlers.get("*")?.forEach((fn) => fn({ event, data }));
  }

  async start() {
    this.stopped = false;
    this.status = "connecting";
    this.emit("status", this.status);
    try {
      const { ticket } = await api<{ ticket: string }>("/auth/ws-ticket/", { method: "POST" });
      if (this.stopped) return;
      const ws = new WebSocket(wsUrl(ticket));
      this.ws = ws;
      ws.onopen = () => {
        const reconnected = this.retry > 0;
        this.retry = 0;
        this.status = "open";
        this.emit("status", this.status);
        if (reconnected) this.emit("reconnected", {});
        this.pingTimer = window.setInterval(() => this.send({ type: "ping" }), 30_000);
      };
      ws.onmessage = (e) => {
        try {
          const msg = JSON.parse(e.data);
          this.emit(msg.event, msg.data);
        } catch { /* ignore malformed */ }
      };
      ws.onclose = () => this.scheduleReconnect();
    } catch {
      this.scheduleReconnect();
    }
  }

  private scheduleReconnect() {
    window.clearInterval(this.pingTimer);
    this.ws = null;
    this.status = "closed";
    this.emit("status", this.status);
    if (this.stopped) return;
    const delay = Math.min(30_000, 1000 * 2 ** this.retry) + Math.random() * 500;
    this.retry += 1;
    this.retryTimer = window.setTimeout(() => this.start(), delay);
  }

  send(payload: unknown) {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(payload));
  }

  stop() {
    this.stopped = true;
    window.clearInterval(this.pingTimer);
    window.clearTimeout(this.retryTimer);
    this.ws?.close();
    this.ws = null;
  }
}

export const realtime = new Realtime();
