import { AlertCircle, Check, CheckCheck, Clock, Copy, CornerUpLeft, MessagesSquare, MoreHorizontal, Pencil, Pin, SmilePlus, Trash2 } from "lucide-react";
import { useRef, useState } from "react";
import { deleteMessage, editMessage, nameOf, react, retryMessage, togglePin, useStore } from "../lib/store";
import { decodeMentions, encodeMentions, plainText } from "../lib/richtext";
import type { Message, Quote } from "../lib/types";
import AuthedFile from "./AuthedFile";
import EmojiPicker from "./EmojiPicker";
import RichText from "./RichText";
import { Avatar, formatTime } from "./ui";

const QUICK = ["👍", "✅", "🙏", "😂", "👀"];

export function scrollToMessage(id: number) {
  const el = document.getElementById(`m${id}`);
  if (!el) return false;
  el.scrollIntoView({ block: "center", behavior: "smooth" });
  el.classList.remove("flash");
  void el.offsetWidth;
  el.classList.add("flash");
  return true;
}

export function QuoteBlock({ q, onClick, compact }: { q: Quote; onClick?: () => void; compact?: boolean }) {
  const text = q.deleted ? "Message deleted" : plainText(q.body, nameOf) || (q.has_attachment ? "Attachment" : "");
  return (
    <button type="button" onClick={onClick} disabled={!onClick}
      className={`block w-full rounded-md border-l-[3px] border-teal bg-ink/[0.04] px-2.5 py-1 text-left dark:bg-white/[0.04] ${compact ? "" : "mb-1"}`}>
      <span className="block text-[12.5px] font-semibold text-teal">{q.author?.name ?? "Unknown"}</span>
      <span className={`line-clamp-2 text-[13px] text-muted ${q.deleted ? "italic" : ""}`}>{text}</span>
    </button>
  );
}

type Props = {
  m: Message; compact: boolean; bubble?: boolean; showAuthorInBubble?: boolean; readUpTo?: number;
  onOpenThread?: (id: number) => void; onQuote?: (m: Message) => void; inThread?: boolean;
};

export default function MessageItem({ m, compact, bubble, showAuthorInBubble, readUpTo = 0, onOpenThread, onQuote, inThread }: Props) {
  const me = useStore((s) => s.me)!;
  const role = useStore((s) => s.ws?.role);
  const online = useStore((s) => (m.author ? s.online.has(m.author.id) : false));
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [picker, setPicker] = useState(false);
  const [menu, setMenu] = useState(false);
  const [touchBar, setTouchBar] = useState(false);
  const [dx, setDx] = useState(0);
  const touch = useRef<{ x: number; y: number; t: number; timer?: number } | null>(null);
  const mine = m.author?.id === me.id;
  const canModerate = role === "owner" || role === "admin";
  const live = !m.deleted && !m.pending && m.id > 0 && !editing;

  if (m.kind === "system") {
    return <div id={`m${m.id}`} className="px-5 py-1.5 text-center text-[12.5px] text-faint">{m.body}</div>;
  }

  const startEdit = () => { setDraft(decodeMentions(m.body, nameOf).text); setEditing(true); setMenu(false); };
  const saveEdit = async () => {
    const { picked } = decodeMentions(m.body, nameOf);
    await editMessage(m.id, encodeMentions(draft, picked));
    setEditing(false);
  };

  // Mobile: swipe right to reply, long-press for actions.
  const onTouchStart = (e: React.TouchEvent) => {
    const t = e.touches[0];
    touch.current = { x: t.clientX, y: t.clientY, t: Date.now(),
      timer: window.setTimeout(() => live && setTouchBar(true), 450) };
  };
  const onTouchMove = (e: React.TouchEvent) => {
    const st = touch.current;
    if (!st) return;
    const t = e.touches[0];
    const mx = t.clientX - st.x, my = Math.abs(t.clientY - st.y);
    if (Math.abs(mx) > 8 || my > 8) window.clearTimeout(st.timer);
    if (mx > 0 && my < 30 && live && onQuote) setDx(Math.min(mx, 72));
  };
  const onTouchEnd = () => {
    window.clearTimeout(touch.current?.timer);
    if (dx > 56 && onQuote) { onQuote(m); navigator.vibrate?.(10); }
    setDx(0);
    touch.current = null;
  };

  const meta = (
    <span className="ml-2 inline-flex translate-y-[3px] items-center gap-1 align-baseline font-mono text-[10.5px] whitespace-nowrap text-faint float-right">
      {m.edited_at && <span>edited</span>}
      {formatTime(m.created_at)}
      {mine && bubble && (m.pending ? <Clock size={12} aria-label="Sending" />
        : m.failed ? null
        : readUpTo >= m.id ? <CheckCheck size={14} className="text-teal" aria-label="Read" />
        : <Check size={14} aria-label="Sent" />)}
    </span>
  );

  const body = m.deleted ? (
    <p className="text-[14px] text-faint italic">This message was deleted.</p>
  ) : editing ? (
    <div className="my-1 min-w-64">
      <textarea value={draft} onChange={(e) => setDraft(e.target.value)} autoFocus rows={2}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); saveEdit(); }
          if (e.key === "Escape") setEditing(false);
        }}
        className="w-full rounded-lg border border-teal bg-surface p-2 text-[15px] outline-none" />
      <div className="mt-1 text-xs text-muted">Enter to save · Esc to cancel</div>
    </div>
  ) : (
    <div className={`text-[15px] leading-[1.5] break-words ${m.pending ? "opacity-70" : ""}`}>
      <RichText body={m.body} />
      {bubble && meta}
    </div>
  );

  const extras = (
    <>
      {m.failed && (
        <button onClick={() => retryMessage(m)} className="mt-1 flex items-center gap-1 text-xs text-danger">
          <AlertCircle size={13} /> Not sent. Tap to retry.
        </button>
      )}
      {!m.deleted && m.attachments.length > 0 && (
        <div className="mt-1.5 flex flex-wrap gap-2">{m.attachments.map((a) => <AuthedFile key={a.id} att={a} />)}</div>
      )}
    </>
  );

  const reactions = m.reactions.length > 0 && (
    <div className={`mt-1 flex flex-wrap gap-1 ${bubble && mine ? "justify-end" : ""}`}>
      {m.reactions.map((r) => {
        const meToo = r.user_ids.includes(me.id);
        return (
          <button key={r.emoji} onClick={() => react(m.id, r.emoji)}
            title={r.user_ids.map((id) => nameOf(id) ?? "someone").join(", ")}
            className={`flex items-center gap-1 rounded-full border px-1.5 py-px text-[13px] ${meToo
              ? "border-teal bg-teal-wash" : "border-line bg-surface hover:border-faint"}`}>
            <span>{r.emoji}</span><span className="font-mono text-[11px] text-muted">{r.count}</span>
          </button>
        );
      })}
    </div>
  );

  const threadLink = !inThread && m.reply_count > 0 && m.parent_id === null && (
    <button onClick={() => onOpenThread?.(m.id)} className="mt-1 flex items-center gap-1.5 text-[13px] font-medium text-teal hover:underline">
      <MessagesSquare size={14} />
      {m.reply_count} {m.reply_count === 1 ? "reply" : "replies"}
      {m.last_reply_at && <span className="font-mono text-[11px] font-normal text-faint">last {formatTime(m.last_reply_at)}</span>}
    </button>
  );

  const toolbar = live && (
    <div className={`absolute -top-4 z-10 items-center rounded-lg border border-line bg-surface shadow-sm ${bubble && mine ? "right-full mr-1" : bubble ? "left-full ml-1" : "right-4"} ${
      picker || menu || touchBar ? "flex" : "hidden group-hover:flex group-focus-within:flex"}`}>
      {QUICK.slice(0, 3).map((e) => (
        <button key={e} onClick={() => { react(m.id, e); setTouchBar(false); }} className="p-1.5 text-[15px] leading-none hover:bg-sunk" aria-label={`React ${e}`}>{e}</button>
      ))}
      <Tool label="More reactions" onClick={() => { setPicker(!picker); setMenu(false); }}><SmilePlus size={16} /></Tool>
      {onQuote && <Tool label="Reply" onClick={() => { onQuote(m); setTouchBar(false); }}><CornerUpLeft size={16} /></Tool>}
      {!inThread && m.parent_id === null && !bubble && (
        <Tool label="Reply in thread" onClick={() => onOpenThread?.(m.id)}><MessagesSquare size={16} /></Tool>
      )}
      <Tool label="More actions" onClick={() => { setMenu(!menu); setPicker(false); }}><MoreHorizontal size={16} /></Tool>
      {picker && (
        <EmojiPicker className="absolute top-9 right-0" onClose={() => setPicker(false)}
          onPick={(e) => { react(m.id, e); setPicker(false); setTouchBar(false); }} />
      )}
      {menu && (
        <div className="absolute top-9 right-0 w-48 rounded-lg border border-line bg-surface py-1 shadow-lg shadow-ink/10" onMouseLeave={() => setMenu(false)}>
          {bubble && !inThread && m.parent_id === null && (
            <Item onClick={() => { onOpenThread?.(m.id); setMenu(false); }}><MessagesSquare size={14} />Reply in thread</Item>
          )}
          <Item onClick={() => { navigator.clipboard?.writeText(plainText(m.body, nameOf)); setMenu(false); setTouchBar(false); }}><Copy size={14} />Copy text</Item>
          <Item onClick={() => { togglePin(m.id); setMenu(false); setTouchBar(false); }}><Pin size={14} />{m.is_pinned ? "Unpin" : "Pin"}</Item>
          {mine && <Item onClick={() => { startEdit(); setTouchBar(false); }}><Pencil size={14} />Edit</Item>}
          {(mine || canModerate) && (
            <Item danger onClick={() => { if (confirm("Delete this message for everyone?")) deleteMessage(m.id); setMenu(false); setTouchBar(false); }}>
              <Trash2 size={14} />Delete
            </Item>
          )}
        </div>
      )}
    </div>
  );

  const swipeHint = dx > 0 && (
    <span className="absolute top-1/2 left-2 -translate-y-1/2 text-teal" style={{ opacity: dx / 56 }}><CornerUpLeft size={18} /></span>
  );

  if (bubble) {
    return (
      <div id={`m${m.id}`} className={`group relative flex px-3 md:px-6 ${compact ? "pt-0.5" : "pt-2"} ${mine ? "justify-end" : "justify-start"}`}
        onTouchStart={onTouchStart} onTouchMove={onTouchMove} onTouchEnd={onTouchEnd}>
        {swipeHint}
        <div className="relative max-w-[min(78%,38rem)]" style={{ transform: dx ? `translateX(${dx}px)` : undefined }}>
          <div className={`rounded-2xl px-3 py-1.5 ${mine
            ? `bg-mine ${compact ? "" : "rounded-tr-md"}`
            : `border border-line bg-surface ${compact ? "" : "rounded-tl-md"}`} ${m.mentions_everyone ? "ring-1 ring-marigold" : ""}`}>
            {showAuthorInBubble && !mine && !compact && m.author && (
              <div className="mb-0.5 text-[13px] font-semibold" style={{ color: "var(--teal)" }}>{m.author.name}</div>
            )}
            {m.quote && <QuoteBlock q={m.quote} onClick={() => scrollToMessage(m.quote!.id)} />}
            {body}
            {extras}
            {m.is_pinned && <div className="mt-0.5 flex items-center gap-1 text-[11px] text-marigold"><Pin size={11} />Pinned</div>}
          </div>
          {reactions}
          {threadLink}
          {toolbar}
        </div>
      </div>
    );
  }

  return (
    <div id={`m${m.id}`} onTouchStart={onTouchStart} onTouchMove={onTouchMove} onTouchEnd={onTouchEnd}
      className={`group relative flex gap-3 px-4 md:px-6 ${compact ? "py-0.5" : "pt-3 pb-0.5"} hover:bg-ink/[0.025] dark:hover:bg-white/[0.02] ${
        m.mentions_everyone ? "border-l-2 border-marigold bg-marigold-wash/40" : ""}`}>
      {swipeHint}
      <div className="w-9 shrink-0" style={{ transform: dx ? `translateX(${dx}px)` : undefined }}>
        {compact ? (
          <span className="invisible block pt-[3px] text-right font-mono text-[10px] text-faint group-hover:visible">
            {formatTime(m.created_at).replace(/\s?[AP]M$/i, "")}
          </span>
        ) : m.author && <Avatar name={m.author.name} id={m.author.id} url={m.author.avatar_url} online={online} />}
      </div>
      <div className="min-w-0 flex-1" style={{ transform: dx ? `translateX(${dx}px)` : undefined }}>
        {!compact && (
          <div className="flex items-baseline gap-2">
            <span className="font-semibold">{m.author?.name ?? "Deleted user"}</span>
            <span className="font-mono text-[11px] text-faint">{formatTime(m.created_at)}</span>
            {m.edited_at && <span className="text-[11px] text-faint">edited</span>}
            {m.is_pinned && <span className="flex items-center gap-0.5 text-[11px] text-marigold"><Pin size={11} />pinned</span>}
            {m.also_in_channel && !inThread && <span className="text-[12px] text-faint">replied in a thread</span>}
          </div>
        )}
        {m.quote && <div className="max-w-xl"><QuoteBlock q={m.quote} onClick={() => scrollToMessage(m.quote!.id)} /></div>}
        {body}
        {extras}
        {reactions}
        {threadLink}
      </div>
      {toolbar}
    </div>
  );
}

function Tool({ children, label, onClick }: { children: React.ReactNode; label: string; onClick: () => void }) {
  return (
    <button onClick={onClick} title={label} aria-label={label} className="p-1.5 text-muted hover:bg-sunk hover:text-ink">
      {children}
    </button>
  );
}

function Item({ children, onClick, danger }: { children: React.ReactNode; onClick: () => void; danger?: boolean }) {
  return (
    <button onClick={onClick} className={`flex w-full items-center gap-2.5 px-3 py-1.5 text-left text-sm hover:bg-sunk ${danger ? "text-danger" : ""}`}>
      {children}
    </button>
  );
}
