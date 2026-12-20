import { useEffect, useRef } from "react";

// A small curated set covers almost every work-chat reaction without a 500 KB library.
const GROUPS: [string, string[]][] = [
  ["Common", ["👍", "🙏", "✅", "❤️", "😂", "🎉", "👀", "🔥", "💯", "👏", "🙌", "😊"]],
  ["Faces", ["😀", "😅", "🙂", "😉", "😍", "🤔", "😐", "😬", "😮", "😢", "😴", "🤝"]],
  ["Work", ["📌", "📎", "📅", "⏰", "📈", "📉", "💡", "⚠️", "❗", "❓", "🚀", "☕"]],
];

export default function EmojiPicker({ onPick, onClose, className = "" }: {
  onPick: (e: string) => void; onClose: () => void; className?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const out = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) onClose(); };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    setTimeout(() => document.addEventListener("mousedown", out));
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", out); document.removeEventListener("keydown", esc); };
  }, [onClose]);
  return (
    <div ref={ref} className={`z-30 w-[17rem] rounded-xl border border-line bg-surface p-2 shadow-lg shadow-ink/10 ${className}`}>
      {GROUPS.map(([name, list]) => (
        <div key={name} className="mb-1">
          <div className="px-1 pb-1 font-mono text-[10px] tracking-wide text-faint uppercase">{name}</div>
          <div className="grid grid-cols-8 gap-0.5">
            {list.map((e) => (
              <button key={e} onClick={() => onPick(e)} className="rounded-md p-1 text-lg leading-none hover:bg-sunk" aria-label={`Use ${e}`}>{e}</button>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
