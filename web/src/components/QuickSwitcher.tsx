import { Hash, Lock, Megaphone } from "lucide-react";
import { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "../lib/api";
import { conversationTitle, upsertConversation, useStore } from "../lib/store";
import type { Conversation } from "../lib/types";
import { Avatar, Kbd } from "./ui";

type Hit = { key: string; label: string; sub: string; icon: React.ReactNode; go: () => void };

export default function QuickSwitcher({ onClose }: { onClose: () => void }) {
  const ws = useStore((s) => s.ws!);
  const meId = useStore((s) => s.me!.id);
  const conversations = useStore((s) => s.conversations);
  const members = useStore((s) => s.members);
  const online = useStore((s) => s.online);
  const nav = useNavigate();
  const [q, setQ] = useState("");
  const [sel, setSel] = useState(0);

  const hits = useMemo<Hit[]>(() => {
    const needle = q.trim().toLowerCase();
    const convs = Object.values(conversations)
      .filter((c) => conversationTitle(c).toLowerCase().includes(needle))
      .sort((a, b) => (b.last_message_at ?? "").localeCompare(a.last_message_at ?? ""))
      .slice(0, 8)
      .map<Hit>((c) => ({
        key: `c${c.id}`, label: conversationTitle(c), sub: c.kind === "channel" ? c.topic || "Channel" : "Direct message",
        icon: icon(c), go: () => nav(`/w/${ws.slug}/c/${c.id}`),
      }));
    const dmWith = new Set(Object.values(conversations).filter((c) => c.kind === "dm" && c.dm_users?.length === 1).map((c) => c.dm_users![0].id));
    const people = needle ? members
      .filter((m) => m.is_active && m.user_id !== meId && !dmWith.has(m.user_id) && (m.name + m.email).toLowerCase().includes(needle))
      .slice(0, 5)
      .map<Hit>((m) => ({
        key: `u${m.user_id}`, label: m.name, sub: m.title || "Start a direct message",
        icon: <Avatar name={m.name} id={m.user_id} size={28} round online={online.has(m.user_id)} />,
        go: async () => {
          const c = await api<Conversation>(`/w/${ws.slug}/dms/`, { method: "POST", json: { user_ids: [m.user_id] } });
          upsertConversation(c);
          nav(`/w/${ws.slug}/c/${c.id}`);
        },
      })) : [];
    return [...convs, ...people];
  }, [q, conversations, members, meId, online, nav, ws.slug]);

  function run(h: Hit | undefined) {
    if (!h) return;
    h.go();
    onClose();
  }

  return (
    <div className="fixed inset-0 z-50 flex justify-center bg-ink/30 p-4 pt-[12vh]" onMouseDown={onClose}>
      <div className="h-fit w-full max-w-lg overflow-hidden rounded-2xl border border-line bg-surface shadow-2xl shadow-ink/20" onMouseDown={(e) => e.stopPropagation()}
        role="dialog" aria-label="Jump to a chat or person">
        <input autoFocus value={q} onChange={(e) => { setQ(e.target.value); setSel(0); }} placeholder="Jump to a chat or person"
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") { e.preventDefault(); setSel((s) => Math.min(s + 1, hits.length - 1)); }
            if (e.key === "ArrowUp") { e.preventDefault(); setSel((s) => Math.max(s - 1, 0)); }
            if (e.key === "Enter") run(hits[sel]);
            if (e.key === "Escape") onClose();
          }}
          className="w-full border-b border-line bg-transparent px-5 py-4 font-display text-lg outline-none placeholder:text-faint" />
        <ul className="max-h-[50vh] overflow-y-auto p-1.5" role="listbox">
          {hits.map((h, i) => (
            <li key={h.key} role="option" aria-selected={i === sel}>
              <button onMouseEnter={() => setSel(i)} onClick={() => run(h)}
                className={`flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left ${i === sel ? "bg-teal-wash" : ""}`}>
                <span className="grid h-7 w-7 shrink-0 place-items-center text-muted">{h.icon}</span>
                <span className="min-w-0 flex-1"><span className="block truncate font-medium">{h.label}</span>
                  <span className="block truncate text-xs text-muted">{h.sub}</span></span>
              </button>
            </li>
          ))}
          {hits.length === 0 && <li className="px-4 py-6 text-center text-sm text-muted">No chats or people match “{q}”.</li>}
        </ul>
        <div className="flex gap-3 border-t border-line px-4 py-2 text-[11px] text-muted"><span><Kbd>↑↓</Kbd> move</span><span><Kbd>Enter</Kbd> open</span><span><Kbd>Esc</Kbd> close</span></div>
      </div>
    </div>
  );
}

function icon(c: Conversation) {
  if (c.kind === "dm") {
    const u = c.dm_users?.[0];
    return u ? <Avatar name={u.name} id={u.id} size={28} round /> : null;
  }
  return c.posting_restricted ? <Megaphone size={17} /> : c.is_private ? <Lock size={16} /> : <Hash size={17} />;
}
