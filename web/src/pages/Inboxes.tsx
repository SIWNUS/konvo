import { ArrowLeft, ArrowUp, AtSign, MessagesSquare, Search, Sparkles } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import Memo from "../components/Memo";
import RichText from "../components/RichText";
import { Avatar, formatListTime, inputClass } from "../components/ui";
import { api } from "../lib/api";
import { ai, useStore } from "../lib/store";
import type { ConvRef, Memo as MemoT, Message } from "../lib/types";

function Page({ title, children, toolbar, footer }: { title: string; children: React.ReactNode; toolbar?: React.ReactNode; footer?: React.ReactNode }) {
  const slug = useStore((s) => s.ws!.slug);
  return (
    <div className="flex min-w-0 flex-1 flex-col">
      <header className="flex h-14 shrink-0 items-center gap-2 border-b border-line bg-surface px-3 md:px-6">
        <Link to={`/w/${slug}`} className="rounded-lg p-1.5 text-muted md:hidden" aria-label="Back to chats"><ArrowLeft size={21} /></Link>
        <h1 className="font-display text-[19px] font-semibold tracking-tight">{title}</h1>
      </header>
      {toolbar}
      <div className="scroll-thin flex-1 overflow-y-auto">
        <div className="flex min-h-full flex-col p-3 md:p-6 xl:p-8">{children}</div>
      </div>
      {footer}
    </div>
  );
}

function Card({ m, conv, badge, onClick }: { m: Message; conv: ConvRef; badge?: React.ReactNode; onClick: () => void }) {
  return (
    <button onClick={onClick} className="block h-full w-full rounded-xl border border-line bg-surface p-3.5 text-left transition-colors hover:border-teal">
      <div className="flex gap-3">
        {m.author && <Avatar name={m.author.name} id={m.author.id} url={m.author.avatar_url} size={34} />}
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline gap-2">
            <span className="font-semibold">{m.author?.name}</span>
            <span className="truncate text-[12.5px] text-muted">{conv.kind === "channel" ? `in #${conv.name}` : "in a direct message"}</span>
            <span className="ml-auto shrink-0 font-mono text-[11px] text-faint">{formatListTime(m.created_at)}</span>
          </div>
          <div className="mt-0.5 line-clamp-3 text-[14.5px]"><RichText body={m.body} /></div>
          {badge && <div className="mt-1.5">{badge}</div>}
        </div>
      </div>
    </button>
  );
}

/** Card lists fill the pane: as many columns as fit, never a lone narrow strip. */
function Grid({ children }: { children: React.ReactNode }) {
  return <div className="grid content-start gap-3 [grid-template-columns:repeat(auto-fill,minmax(min(100%,26rem),1fr))]">{children}</div>;
}

function Empty({ icon: Icon, title, children }: { icon: typeof AtSign; title: string; children: React.ReactNode }) {
  return (
    <div className="grid flex-1 place-items-center rounded-2xl border border-dashed border-line p-8">
      <div className="max-w-sm text-center">
        <div className="mx-auto mb-4 grid h-12 w-12 place-items-center rounded-xl bg-sunk text-teal"><Icon size={22} /></div>
        <p className="font-display text-xl font-semibold">{title}</p>
        <p className="mt-1.5 text-[15px] text-muted">{children}</p>
      </div>
    </div>
  );
}

function useOpen() {
  const slug = useStore((s) => s.ws!.slug);
  const nav = useNavigate();
  return (m: Message) => nav(m.parent_id ? `/w/${slug}/c/${m.conversation_id}/t/${m.parent_id}#m${m.id}` : `/w/${slug}/c/${m.conversation_id}#m${m.id}`);
}

export function MentionsPage() {
  const slug = useStore((s) => s.ws!.slug);
  const open = useOpen();
  const [items, setItems] = useState<{ message: Message; read: boolean; conversation: ConvRef }[] | null>(null);
  useEffect(() => { api<typeof items>(`/w/${slug}/mentions/`).then(setItems); }, [slug]);
  return (
    <Page title="Mentions">
      {items?.length === 0 && <Empty icon={AtSign} title="No mentions yet">When someone @mentions you, the message shows up here so you can answer it without hunting.</Empty>}
      {!!items?.length && <Grid>{items.map((i) => (
        <Card key={i.message.id} m={i.message} conv={i.conversation} onClick={() => open(i.message)}
          badge={!i.read && <span className="rounded bg-marigold-wash px-1.5 py-px font-mono text-[10.5px] text-marigold uppercase">unread</span>} />
      ))}</Grid>}
    </Page>
  );
}

export function ThreadsPage() {
  const slug = useStore((s) => s.ws!.slug);
  const nav = useNavigate();
  const [items, setItems] = useState<{ root: Message; unread: number; conversation: ConvRef }[] | null>(null);
  useEffect(() => { api<typeof items>(`/w/${slug}/threads/`).then(setItems); }, [slug]);
  return (
    <Page title="Threads">
      {items?.length === 0 && <Empty icon={MessagesSquare} title="No threads yet">Reply to any message to start one. Threads you start, join or are mentioned in are collected here.</Empty>}
      {!!items?.length && <Grid>{items.map((i) => (
        <Card key={i.root.id} m={i.root} conv={i.conversation} onClick={() => nav(`/w/${slug}/c/${i.root.conversation_id}/t/${i.root.id}`)}
          badge={<span className="text-[13px] font-medium text-teal">{i.root.reply_count} {i.root.reply_count === 1 ? "reply" : "replies"}
            {i.unread > 0 && <span className="ml-2 rounded bg-marigold-wash px-1.5 py-px font-mono text-[10.5px] text-marigold uppercase">{i.unread} new</span>}</span>} />
      ))}</Grid>}
    </Page>
  );
}

export function SearchPage() {
  const slug = useStore((s) => s.ws!.slug);
  const open = useOpen();
  const [params, setParams] = useSearchParams();
  const [q, setQ] = useState(params.get("q") ?? "");
  const [results, setResults] = useState<(Message & { conversation: ConvRef })[] | null>(null);

  useEffect(() => {
    const query = params.get("q") ?? "";
    if (query.length < 2) { setResults(null); return; }
    api<(Message & { conversation: ConvRef })[]>(`/w/${slug}/search/?q=${encodeURIComponent(query)}`).then(setResults);
  }, [params, slug]);

  return (
    <Page title="Search" toolbar={
      <form className="border-b border-line bg-surface px-3 py-3 md:px-6" onSubmit={(e) => { e.preventDefault(); setParams({ q }); }}>
        <div className="relative">
          <Search size={16} className="absolute top-3 left-3 text-faint" />
          <input autoFocus className={`${inputClass} pl-9`} placeholder="Search messages in your chats" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
      </form>
    }>
      {results === null && <Empty icon={Search} title="Search every chat you're in">Type at least two letters. Results come from channels you've joined and your direct messages only.</Empty>}
      {results?.length === 0 && <Empty icon={Search} title="Nothing found">No messages contain “{params.get("q")}”. Try a shorter or different word.</Empty>}
      {!!results?.length && <Grid>{results.map((m) => <Card key={m.id} m={m} conv={m.conversation} onClick={() => open(m)} />)}</Grid>}
    </Page>
  );
}

type Turn = { q: string; memo: MemoT | null; error?: string };

export function AskPage() {
  const ws = useStore((s) => s.ws!);
  const aiState = useStore((s) => s.ai);
  const conversations = useStore((s) => s.conversations);
  const channels = useMemo(() => Object.values(conversations).filter((c) => c.kind === "channel")
    .sort((a, b) => (b.last_message_at ?? "").localeCompare(a.last_message_at ?? "")).slice(0, 2), [conversations]);
  const [q, setQ] = useState("");
  const [turns, setTurns] = useState<Turn[]>([]);
  const [busy, setBusy] = useState(false);
  const isManager = ws.role === "owner" || ws.role === "admin";

  const examples = useMemo(() => [
    ...channels.map((c) => `What's been decided in #${c.name} this week?`),
    "Who is working on the release?",
  ].slice(0, 3), [channels]);

  async function submit(question = q) {
    const text = question.trim();
    if (text.length < 3 || busy) return;
    setQ(""); setBusy(true);
    setTurns((t) => [...t, { q: text, memo: null }]);
    try {
      const r = await ai.ask(text);
      setTurns((t) => t.map((x, i) => i === t.length - 1 ? { ...x, memo: { kind: "ask", title: "Answer", meta: `${r.citations.length} sources`, text: r.answer, citations: r.citations } } : x));
    } catch (e) {
      setTurns((t) => t.map((x, i) => i === t.length - 1 ? { ...x, error: (e as Error).message } : x));
    }
    setBusy(false);
  }

  if (aiState && !aiState.available) {
    return (
      <Page title="Ask">
        <Empty icon={Sparkles} title="Ask isn't available here">
          {!aiState.configured
            ? (isManager ? "No AI account is connected. Add your own API key under AI in People and workspace settings (Gemini has a free tier)."
              : "No AI account is connected yet. Ask an admin to add one.")
            : isManager ? "AI is switched off for this workspace. You can turn it on in People and workspace settings."
            : "An admin has switched AI off for this workspace."}
        </Empty>
      </Page>
    );
  }

  return (
    <Page title="Ask" footer={
      <form onSubmit={(e) => { e.preventDefault(); submit(); }} className="border-t border-line bg-paper px-3 py-3 md:px-6">
        <div className="flex items-end gap-2 rounded-2xl border border-line bg-surface p-1.5 focus-within:border-teal">
          <textarea value={q} onChange={(e) => setQ(e.target.value)} rows={1} placeholder="Ask about anything discussed in your chats"
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); submit(); } }}
            className="max-h-40 flex-1 resize-none bg-transparent px-2.5 py-2 focus-visible:outline-none text-[15px] outline-none placeholder:text-faint" aria-label="Your question" />
          <button disabled={busy || q.trim().length < 3} className="grid h-9 w-9 place-items-center rounded-full bg-teal text-white disabled:opacity-30 dark:text-paper" aria-label="Ask">
            <ArrowUp size={18} />
          </button>
        </div>
      </form>
    }>
      <div className="grid flex-1 items-start gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(18rem,26rem)] xl:gap-10">
        <div className="min-w-0">
          {turns.length === 0 && (
            <div className="pt-2 md:pt-8">
              <p className="max-w-2xl font-display text-[30px] leading-tight font-semibold tracking-tight md:text-[40px]">Find what was said, without scrolling for it.</p>
              <p className="mt-3 max-w-xl text-[15px] text-muted">
                Answers only use messages from chats you're in, and every answer lists the messages it came from so you can check it.
              </p>
            </div>
          )}
          {turns.map((t, i) => (
            <div key={i} className="mb-5">
              <div className="mb-1 flex justify-end"><p className="max-w-[80%] rounded-2xl rounded-tr-md bg-mine px-3.5 py-2 text-[15px]">{t.q}</p></div>
              <div className="-mx-4">
                {t.error ? <p className="mx-4 text-sm text-danger">{t.error}</p>
                  : <Memo memo={t.memo} loading={t.memo ? undefined : "Searching your chats"} />}
              </div>
            </div>
          ))}
        </div>
        <aside className="rounded-2xl border border-line bg-surface p-4 lg:sticky lg:top-0">
          <h2 className="font-mono text-[11px] tracking-wide text-muted uppercase">Try asking</h2>
          <div className="mt-3 space-y-2">
            {examples.map((e) => (
              <button key={e} onClick={() => submit(e)} disabled={busy} className="block w-full rounded-xl border border-line px-3.5 py-2.5 text-left text-[14.5px] hover:border-teal disabled:opacity-50">{e}</button>
            ))}
          </div>
          <p className="mt-4 text-[13px] text-muted">Each answer cites the messages it used. Open a source to see it in its chat.</p>
        </aside>
      </div>
    </Page>
  );
}
