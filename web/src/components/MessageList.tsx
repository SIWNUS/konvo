import { ArrowDown } from "lucide-react";
import { Fragment, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Message } from "../lib/types";
import MessageItem, { scrollToMessage } from "./MessageItem";
import { formatDay } from "./ui";

const GROUP_MS = 5 * 60 * 1000;

export default function MessageList({ messages, hasMore, loading, onLoadOlder, onOpenThread, onQuote, header, top,
  bubbles, groupDm, readUpTo, unreadAfter }: {
  messages: Message[]; hasMore: boolean; loading: boolean; onLoadOlder: () => void;
  onOpenThread: (id: number) => void; onQuote: (m: Message) => void; header?: React.ReactNode; top?: React.ReactNode;
  bubbles: boolean; groupDm: boolean; readUpTo: number; unreadAfter: number | null;
}) {
  const box = useRef<HTMLDivElement>(null);
  const stickToBottom = useRef(true);
  const prevHeight = useRef(0);
  const [awayFromBottom, setAway] = useState(false);
  const firstId = messages[0]?.id;

  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    if (prevHeight.current && el.scrollTop < 50) el.scrollTop = el.scrollHeight - prevHeight.current;
    else if (stickToBottom.current) el.scrollTop = el.scrollHeight;
    prevHeight.current = 0;
  }, [messages.length, firstId]);

  // Open at the first unread message if there is one, or a linked message (#m123).
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const target = /^#m(\d+)$/.exec(window.location.hash)?.[1];
    if (target && scrollToMessage(+target)) { stickToBottom.current = false; return; }
    const divider = el.querySelector("[data-unread]");
    if (divider) { divider.scrollIntoView({ block: "center" }); stickToBottom.current = false; }
    else el.scrollTop = el.scrollHeight;
  }, [messages.length > 0]); // eslint-disable-line react-hooks/exhaustive-deps

  function onScroll() {
    const el = box.current!;
    const fromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    stickToBottom.current = fromBottom < 80;
    setAway(fromBottom > 400);
    if (el.scrollTop < 200 && hasMore && !loading) {
      prevHeight.current = el.scrollHeight;
      onLoadOlder();
    }
  }

  // Collapse runs of 3+ system notices ("X joined") into one expandable line.
  const runs = new Map<number, Message[]>();
  const hidden = new Set<number>();
  for (let i = 0; i < messages.length; i++) {
    if (messages[i].kind !== "system") continue;
    let j = i;
    while (j + 1 < messages.length && messages[j + 1].kind === "system") j++;
    if (j - i >= 2) {
      runs.set(messages[i].id, messages.slice(i, j + 1));
      messages.slice(i + 1, j + 1).forEach((m) => hidden.add(m.id));
    }
    i = j;
  }

  let dividerShown = false;
  return (
    <div className="relative min-h-0 flex-1">
      <div ref={box} onScroll={onScroll} className="scroll-thin h-full overflow-y-auto pb-3">
        {/* Short chats sit at the bottom next to the composer, like WhatsApp, instead of leaving the screen half empty. */}
        <div className="flex min-h-full flex-col justify-end [&>*]:shrink-0">
        {!hasMore && header}
        {top}
        {loading && <div className="py-3 text-center font-mono text-[11px] text-faint">loading…</div>}
        {messages.map((m, i) => {
          if (hidden.has(m.id)) return null;
          const prev = messages[i - 1];
          const newDay = !prev || new Date(prev.created_at).toDateString() !== new Date(m.created_at).toDateString();
          const showDivider = !dividerShown && unreadAfter !== null && m.id > unreadAfter && m.kind === "user" && m.id > 0;
          if (showDivider) dividerShown = true;
          const compact = !newDay && !showDivider && !!prev && prev.kind === "user" && m.kind === "user" &&
            prev.author?.id === m.author?.id && !m.also_in_channel && !prev.deleted && !m.quote &&
            new Date(m.created_at).getTime() - new Date(prev.created_at).getTime() < GROUP_MS;
          return (
            <Fragment key={m.client_id ?? m.id}>
              {newDay && (
                <div className="my-3 flex items-center gap-3 px-6" role="separator">
                  <span className="h-px flex-1 bg-line" />
                  <span className="font-mono text-[11px] tracking-wide text-muted uppercase">{formatDay(m.created_at)}</span>
                  <span className="h-px flex-1 bg-line" />
                </div>
              )}
              {showDivider && (
                <div data-unread className="my-2 flex items-center gap-3 px-6">
                  <span className="h-px flex-1 bg-marigold" />
                  <span className="font-mono text-[11px] tracking-wide text-marigold uppercase">New</span>
                </div>
              )}
              {runs.has(m.id) ? <SystemRun items={runs.get(m.id)!} /> : (
                <MessageItem m={m} compact={compact} bubble={bubbles} showAuthorInBubble={groupDm}
                  readUpTo={readUpTo} onOpenThread={onOpenThread} onQuote={onQuote} />
              )}
            </Fragment>
          );
        })}
        </div>
      </div>
      {awayFromBottom && (
        <button onClick={() => { const el = box.current!; el.scrollTo({ top: el.scrollHeight, behavior: "smooth" }); }}
          className="absolute right-5 bottom-3 grid h-9 w-9 place-items-center rounded-full border border-line bg-surface text-muted shadow-md hover:text-ink"
          aria-label="Jump to latest">
          <ArrowDown size={17} />
        </button>
      )}
    </div>
  );
}

function SystemRun({ items }: { items: Message[] }) {
  const [open, setOpen] = useState(false);
  if (open) return <>{items.map((m) => <div key={m.id} id={`m${m.id}`} className="px-5 py-1 text-center text-[12.5px] text-faint">{m.body}</div>)}</>;
  const joins = items.map((m) => /^(.+) joined #/.exec(m.body)?.[1]).filter(Boolean) as string[];
  const text = joins.length === items.length
    ? `${joins.slice(0, 2).join(", ")} and ${joins.length - 2} ${joins.length - 2 === 1 ? "other" : "others"} joined`
    : `${items.length} updates`;
  return (
    <button onClick={() => setOpen(true)} className="mx-auto block py-1.5 text-[12.5px] text-faint hover:text-muted">
      {text} <span className="underline">show</span>
    </button>
  );
}
