import { Bell, BellOff, ListChecks, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api } from "../lib/api";
import { ai, loadThread, useStore } from "../lib/store";
import type { Memo as MemoT, Message } from "../lib/types";
import Composer from "./Composer";
import Memo from "./Memo";
import MessageItem from "./MessageItem";
import Typing from "./Typing";

export default function ThreadPanel({ rootId, onClose }: { rootId: number; onClose: () => void }) {
  const thread = useStore((s) => s.threads[rootId]);
  const slug = useStore((s) => s.ws?.slug);
  const aiOn = useStore((s) => !!s.ai?.available);
  const [quote, setQuote] = useState<Message | null>(null);
  const [memo, setMemo] = useState<MemoT | null>(null);
  const [summarising, setSummarising] = useState(false);
  const [error, setError] = useState("");
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => { loadThread(rootId).catch(onClose); }, [rootId, onClose]);
  useEffect(() => { if (box.current) box.current.scrollTop = box.current.scrollHeight; }, [thread?.replies.length]);

  async function toggleFollow() {
    if (!thread) return;
    await api(`/w/${slug}/messages/${rootId}/follow/`, { method: "POST", json: { follow: !thread.following } });
    loadThread(rootId);
  }

  async function summarise() {
    setSummarising(true); setError("");
    try {
      const r = await ai.thread(rootId);
      setMemo({ kind: "thread", title: "Thread summary", meta: `${r.message_count} messages`, text: r.summary, citations: r.citations });
    } catch (e) { setError((e as Error).message); }
    setSummarising(false);
  }

  return (
    <aside className="fixed inset-0 z-30 flex flex-col bg-paper md:static md:z-auto md:w-[clamp(380px,32vw,640px)] md:border-l md:border-line">
      <header className="flex h-14 shrink-0 items-center gap-2 border-b border-line bg-surface px-4">
        <h2 className="font-display text-[17px] font-semibold">Thread</h2>
        <div className="ml-auto flex items-center gap-1">
          {aiOn && thread && thread.replies.length > 1 && (
            <button onClick={summarise} disabled={summarising} className="flex items-center gap-1.5 rounded-md px-2 py-1 text-[13px] text-muted hover:bg-sunk hover:text-ink">
              <ListChecks size={15} />Summarise
            </button>
          )}
          {thread && (
            <button onClick={toggleFollow} className="flex items-center gap-1.5 rounded-md px-2 py-1 text-[13px] text-muted hover:bg-sunk hover:text-ink">
              {thread.following ? <><BellOff size={14} />Unfollow</> : <><Bell size={14} />Follow</>}
            </button>
          )}
          <button onClick={onClose} className="rounded-md p-1.5 text-muted hover:bg-sunk" aria-label="Close thread"><X size={18} /></button>
        </div>
      </header>
      {!thread ? (
        <div className="p-6 font-mono text-[11px] text-faint">loading…</div>
      ) : (
        <>
          <div ref={box} className="scroll-thin flex-1 overflow-y-auto py-2">
            <Memo memo={memo} loading={summarising ? "Summarising thread" : undefined} onClose={() => setMemo(null)} />
            {error && <p className="px-5 text-sm text-danger">{error}</p>}
            <MessageItem m={thread.root} compact={false} inThread onQuote={setQuote} />
            <div className="my-2 flex items-center gap-3 px-6">
              <span className="font-mono text-[11px] tracking-wide text-muted uppercase">{thread.replies.length} {thread.replies.length === 1 ? "reply" : "replies"}</span>
              <span className="h-px flex-1 bg-line" />
            </div>
            {thread.replies.map((m, i) => {
              const prev = thread.replies[i - 1];
              const compact = !!prev && prev.author?.id === m.author?.id && !m.quote &&
                new Date(m.created_at).getTime() - new Date(prev.created_at).getTime() < 300_000;
              return <MessageItem key={m.client_id ?? m.id} m={m} compact={compact} inThread onQuote={setQuote} />;
            })}
          </div>
          <Typing conversationId={thread.root.conversation_id} threadId={rootId} />
          <Composer conversationId={thread.root.conversation_id} parentId={rootId} placeholder="Reply in thread"
            quote={quote} onClearQuote={() => setQuote(null)} />
        </>
      )}
    </aside>
  );
}
