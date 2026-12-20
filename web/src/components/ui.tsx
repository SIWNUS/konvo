import { X } from "lucide-react";
import { useEffect, type ReactNode } from "react";

// Muted, earthy avatar fills: distinguishable, never candy-bright.
const fills = ["#2f6f68", "#7a5c2e", "#4f6a8f", "#8a4b4b", "#5b6e3a", "#6b5487", "#3f7f8f", "#8a6a3b"];

export function Avatar({ name, id, url, size = 36, online, round }: {
  name: string; id: number; url?: string; size?: number; online?: boolean; round?: boolean;
}) {
  const initials = name.split(/\s+/).map((p) => p[0]).filter(Boolean).slice(0, 2).join("").toUpperCase();
  const radius = round ? "9999px" : `${Math.round(size * 0.3)}px`;
  return (
    <div className="relative shrink-0" style={{ width: size, height: size }}>
      {url ? (
        <img src={url} alt="" className="h-full w-full object-cover" style={{ borderRadius: radius }} />
      ) : (
        <div className="grid h-full w-full place-items-center font-display font-semibold text-white"
             style={{ background: fills[Math.abs(id) % fills.length], fontSize: size * 0.4, borderRadius: radius }}>
          {initials}
        </div>
      )}
      {online && (
        <span className="absolute -right-0.5 -bottom-0.5 rounded-full border-2 border-surface bg-teal"
              style={{ width: Math.max(10, size * 0.3), height: Math.max(10, size * 0.3) }} aria-label="Online" />
      )}
    </div>
  );
}

export function Modal({ title, onClose, children, wide }: {
  title: string; onClose: () => void; children: ReactNode; wide?: boolean;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-ink/30 sm:items-center sm:p-4" onMouseDown={onClose}>
      <div className={`max-h-[88vh] w-full ${wide ? "sm:max-w-2xl" : "sm:max-w-md"} overflow-hidden rounded-t-2xl border border-line bg-surface sm:rounded-2xl`}
           onMouseDown={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label={title}>
        <div className="flex items-center justify-between px-5 pt-4 pb-3">
          <h2 className="font-display text-lg font-semibold">{title}</h2>
          <button onClick={onClose} className="rounded-md p-1 text-muted hover:bg-sunk" aria-label="Close"><X size={18} /></button>
        </div>
        <div className="scroll-thin max-h-[calc(88vh-60px)] overflow-y-auto px-5 pb-5">{children}</div>
      </div>
    </div>
  );
}

export function Button({ children, variant = "primary", className = "", ...rest }:
  React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "primary" | "quiet" | "danger" }) {
  const styles = {
    primary: "bg-teal text-white hover:bg-teal-strong disabled:opacity-40 dark:text-paper",
    quiet: "text-muted hover:bg-sunk hover:text-ink",
    danger: "bg-danger text-white hover:opacity-90",
  }[variant];
  return (
    <button {...rest} className={`inline-flex items-center justify-center gap-2 rounded-lg px-3.5 py-2 text-sm font-medium transition-colors ${styles} ${className}`}>
      {children}
    </button>
  );
}

export const inputClass =
  "w-full rounded-lg border border-line bg-surface px-3 py-2 text-[15px] outline-none transition-colors placeholder:text-faint focus:border-teal";

export function ErrorText({ children }: { children?: ReactNode }) {
  return children ? <p className="mt-2 text-sm text-danger" role="alert">{children}</p> : null;
}

export function Kbd({ children }: { children: ReactNode }) {
  return <kbd className="rounded border border-line bg-sunk px-1 font-mono text-[10px] text-muted">{children}</kbd>;
}

export function formatTime(iso: string) {
  return new Date(iso).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

/** Chat-list style: time today, weekday this week, date otherwise. */
export function formatListTime(iso: string) {
  const d = new Date(iso);
  const now = new Date();
  if (d.toDateString() === now.toDateString()) return formatTime(iso);
  const days = (now.getTime() - d.getTime()) / 86_400_000;
  if (days < 6) return d.toLocaleDateString([], { weekday: "short" });
  return d.toLocaleDateString([], { day: "numeric", month: "short" });
}

export function formatDay(iso: string) {
  const d = new Date(iso);
  const today = new Date();
  const yest = new Date(); yest.setDate(today.getDate() - 1);
  if (d.toDateString() === today.toDateString()) return "Today";
  if (d.toDateString() === yest.toDateString()) return "Yesterday";
  return d.toLocaleDateString([], { weekday: "long", day: "numeric", month: "long" });
}

export function lastSeenText(iso: string | null | undefined) {
  if (!iso) return "offline";
  const mins = Math.round((Date.now() - new Date(iso).getTime()) / 60_000);
  if (mins < 1) return "last seen just now";
  if (mins < 60) return `last seen ${mins} min ago`;
  const d = new Date(iso);
  if (d.toDateString() === new Date().toDateString()) return `last seen today at ${formatTime(iso)}`;
  return `last seen ${formatListTime(iso)}`;
}

export function formatSize(n: number) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

export function formatDuration(sec: number) {
  if (!isFinite(sec)) return "0:00";
  const s = Math.max(0, Math.round(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

export function timeAgo(iso: string) {
  const mins = Math.round((Date.now() - new Date(iso).getTime()) / 60_000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.round(hours / 24);
  return days < 30 ? `${days} d ago` : new Date(iso).toLocaleDateString([], { day: "numeric", month: "short" });
}

export function Switch({ checked, onChange, label, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <button role="switch" aria-checked={checked} aria-label={label} disabled={disabled} onClick={() => onChange(!checked)}
      className={`relative h-6 w-10 shrink-0 rounded-full transition-colors disabled:opacity-50 ${checked ? "bg-teal" : "bg-line"}`}>
      <span className={`absolute top-0.5 left-0.5 h-5 w-5 rounded-full bg-white shadow-sm transition-transform ${checked ? "translate-x-4" : ""}`} />
    </button>
  );
}
