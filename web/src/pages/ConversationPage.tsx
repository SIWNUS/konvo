import { ArrowLeft, Hash, ListChecks, Lock, Megaphone, Pin, Star, UserPlus, Users } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import Composer from "../components/Composer";
import Memo from "../components/Memo";
import MessageList from "../components/MessageList";
import MessageItem from "../components/MessageItem";
import { AddPeopleModal } from "../components/Modals";
import ThreadPanel from "../components/ThreadPanel";
import Typing, { typingText, useTypingNames } from "../components/Typing";
import { Avatar, lastSeenText, Modal } from "../components/ui";
import { api } from "../lib/api";
import { ai, conversationTitle, loadMessages, markRead, upsertConversation, useStore } from "../lib/store";
import type { Conversation, Memo as MemoT, Message, UserBrief } from "../lib/types";

export default function ConversationPage() {
  const { slug, cid, tid } = useParams();
  const id = Number(cid);
  const threadId = tid ? Number(tid) : null;
  const nav = useNavigate();
  const conv = useStore((s) => s.conversations[id]);
  const list = useStore((s) => s.messages[id]);
  const role = useStore((s) => s.ws!.role);
  const meId = useStore((s) => s.me!.id);
  const aiOn = useStore((s) => !!s.ai?.available);
  const [panel, setPanel] = useState<"members" | "pins" | "add" | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [quote, setQuote] = useState<Message | null>(null);
  const [memo, setMemo] = useState<MemoT | null>(null);
  const [memoLoading, setMemoLoading] = useState(false);
  const [memoError, setMemoError] = useState("");
  const unreadAfter = useRef<number | null>(null);

  useEffect(() => {
    useStore.setState({ activeConversation: id });
    setNotFound(false); setQuote(null); setMemo(null); setMemoError("");
    const c = useStore.getState().conversations[id];
    unreadAfter.current = c && c.unread > 0 ? c.last_read_message_id ?? 0 : null;
    loadMessages(id).catch(() => setNotFound(true));
    return () => useStore.setState({ activeConversation: null });
  }, [id]);

  const lastId = list?.items[list.items.length - 1]?.id;
  useEffect(() => {
    if (!conv || !lastId) return;
    const read = () => document.visibilityState === "visible" && markRead(id).catch(() => {});
    read();
    document.addEventListener("visibilitychange", read);
    return () => document.removeEventListener("visibilitychange", read);
  }, [id, lastId, conv]);

  const openThread = useCallback((mid: number) => nav(`/w/${slug}/c/${id}/t/${mid}`), [nav, slug, id]);
  const closeThread = useCallback(() => nav(`/w/${slug}/c/${id}`), [nav, slug, id]);

  const readUpTo = useMemo(() => {
    const vals = Object.values(conv?.read_states ?? {});
    return vals.length ? Math.min(...vals) : 0;
  }, [conv?.read_states]);

  if (notFound) return <div className="grid flex-1 place-items-center text-sm text-muted">This conversation isn't available to you.</div>;
  if (!conv) return <div className="flex-1" />;

  const isManager = role === "owner" || role === "admin";
  const canPost = !conv.is_archived && (!conv.posting_restricted || conv.my_role === "admin" || isManager);
  const title = conversationTitle(conv);
  const isDm = conv.kind === "dm";
  const last = list?.items.filter((m) => m.kind === "user").at(-1);

  async function toggleStar() {
    const r = await api<{ is_starred: boolean }>(`/w/${slug}/conversations/${id}/me/`, { method: "PATCH", json: { is_starred: !conv.is_starred } });
    upsertConversation({ ...conv, is_starred: r.is_starred });
  }

  async function catchUp() {
    setMemoLoading(true); setMemoError(""); setMemo(null);
    try {
      const r = await ai.catchUp(id);
      setMemo({ kind: "catch-up", title: "Catch-up", text: r.summary, citations: r.citations,
        meta: r.scope === "unread" ? `${r.message_count} unread` : `last ${r.message_count} messages` });
    } catch (e) { setMemoError((e as Error).message); }
    setMemoLoading(false);
  }

  const top = (memoLoading || memo || memoError) && (
    <div className="sticky top-0 z-[6] bg-paper/95 pt-1 backdrop-blur-sm">
      <Memo memo={memo} loading={memoLoading ? "Reading the conversation" : undefined} onClose={() => setMemo(null)} />
      {memoError && <p className="mx-5 my-2 text-sm text-danger" role="alert">{memoError}</p>}
    </div>
  );

  return (
    <div className="flex min-w-0 flex-1">
      <section className={`${threadId ? "hidden md:flex" : "flex"} min-w-0 flex-1 flex-col`}>
        <header className="flex h-14 shrink-0 items-center gap-2 border-b border-line bg-surface px-2 md:px-5">
          <Link to={`/w/${slug}`} className="rounded-lg p-1.5 text-muted md:hidden" aria-label="Back to chats"><ArrowLeft size={21} /></Link>
          <button onClick={() => setPanel("members")} className="flex min-w-0 flex-1 items-center gap-3 text-left">
            <ConvIcon conv={conv} />
            <div className="min-w-0">
              <h1 className="truncate font-display text-[17px] leading-tight font-semibold">{isDm ? title : `#${title}`}</h1>
              <Subtitle conv={conv} />
            </div>
          </button>
          {aiOn && (
            <button onClick={catchUp} disabled={memoLoading} title="Summarise what you missed"
              className="flex items-center gap-1.5 rounded-lg border border-line px-2.5 py-1.5 text-[13px] font-medium text-ink hover:border-teal hover:text-teal disabled:opacity-50">
              <ListChecks size={16} /><span className="hidden sm:inline">Catch up</span>
            </button>
          )}
          <HeaderBtn label={conv.is_starred ? "Unstar" : "Star"} onClick={toggleStar}>
            <Star size={18} className={conv.is_starred ? "fill-marigold-fill text-marigold-fill" : ""} />
          </HeaderBtn>
          <HeaderBtn label="Pinned messages" onClick={() => setPanel("pins")}><Pin size={18} /></HeaderBtn>
          {!isDm && <HeaderBtn label="Add people" onClick={() => setPanel("add")} hideOnMobile><UserPlus size={18} /></HeaderBtn>}
        </header>
        <MessageList
          messages={list?.items ?? []} hasMore={list?.hasMore ?? false} loading={list?.loading ?? true}
          onLoadOlder={() => loadMessages(id, true)} onOpenThread={openThread} onQuote={setQuote}
          bubbles={isDm} groupDm={isDm && (conv.dm_users?.length ?? 0) > 1} readUpTo={readUpTo}
          unreadAfter={unreadAfter.current} top={top}
          header={<Intro conv={conv} title={title} />} />
        {!isDm && <Typing conversationId={id} />}
        <Composer key={id} conversationId={id} quote={quote} onClearQuote={() => setQuote(null)}
          suggest={isDm && !!last && last.author?.id !== meId}
          placeholder={isDm ? "Message" : `Message #${conv.name}`}
          disabledReason={conv.is_archived ? "This channel is archived." : !canPost ? "Only admins can post in this channel." : undefined} />
      </section>
      {threadId && <ThreadPanel key={threadId} rootId={threadId} onClose={closeThread} />}
      {panel === "members" && <MembersModal conv={conv} onClose={() => setPanel(null)} onAdd={() => setPanel("add")} />}
      {panel === "pins" && <PinsModal cid={id} onClose={() => setPanel(null)} onOpenThread={openThread} />}
      {panel === "add" && <AddPeopleModal conversation={conv} onClose={() => setPanel(null)} />}
    </div>
  );
}

function ConvIcon({ conv }: { conv: Conversation }) {
  const online = useStore((s) => s.online);
  if (conv.kind === "dm") {
    const u = conv.dm_users?.[0];
    if ((conv.dm_users?.length ?? 0) > 1) return <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-sunk text-muted"><Users size={17} /></span>;
    return u ? <Avatar name={u.name} id={u.id} url={u.avatar_url} size={36} round online={online.has(u.id)} /> : null;
  }
  return (
    <span className="grid h-9 w-9 shrink-0 place-items-center rounded-[11px] bg-sunk text-muted">
      {conv.posting_restricted ? <Megaphone size={17} /> : conv.is_private ? <Lock size={16} /> : <Hash size={17} />}
    </span>
  );
}

/** WhatsApp-style status line: typing, online, last seen; topic for channels. */
function Subtitle({ conv }: { conv: Conversation }) {
  const typing = typingText(useTypingNames(conv.id));
  const online = useStore((s) => s.online);
  const lastSeen = useStore((s) => s.lastSeen);
  let text: string;
  if (typing) text = typing;
  else if (conv.kind === "dm" && conv.dm_users?.length === 1) {
    const u = conv.dm_users[0];
    text = online.has(u.id) ? "online" : lastSeenText(lastSeen[u.id] ?? u.last_seen_at);
  } else if (conv.kind === "dm") text = `${(conv.dm_users?.length ?? 0) + 1} people`;
  else text = conv.topic || (conv.posting_restricted ? "Announcements · only admins post" : "Channel");
  return <p className={`truncate text-[12.5px] ${typing ? "text-teal" : "text-muted"}`}>{text}</p>;
}

function Intro({ conv, title }: { conv: Conversation; title: string }) {
  return (
    <div className="px-6 pt-10 pb-4">
      <h2 className="font-display text-[26px] font-semibold tracking-tight">{conv.kind === "channel" ? `#${title}` : title}</h2>
      <p className="mt-1 max-w-prose text-sm text-muted">
        {conv.kind === "channel"
          ? `This is the start of #${title}.${conv.topic ? ` ${conv.topic}.` : ""} Reply in a thread to keep side conversations out of the way.`
          : "This is the start of your direct messages. Only the people in this chat can read them."}
      </p>
    </div>
  );
}

function HeaderBtn({ children, label, onClick, hideOnMobile }: { children: React.ReactNode; label: string; onClick: () => void; hideOnMobile?: boolean }) {
  return <button onClick={onClick} title={label} aria-label={label} className={`rounded-lg p-2 text-muted hover:bg-sunk hover:text-ink ${hideOnMobile ? "hidden sm:block" : ""}`}>{children}</button>;
}

function MembersModal({ conv, onClose, onAdd }: { conv: Conversation; onClose: () => void; onAdd: () => void }) {
  const slug = useStore((s) => s.ws!.slug);
  const lastSeen = useStore((s) => s.lastSeen);
  const [list, setList] = useState<(UserBrief & { role: string; online: boolean; last_seen_at: string | null })[]>([]);
  useEffect(() => { api<typeof list>(`/w/${slug}/conversations/${conv.id}/members/`).then(setList); }, [slug, conv.id]);
  return (
    <Modal title={conv.kind === "channel" ? `#${conv.name}` : conversationTitle(conv)} onClose={onClose}>
      {conv.topic && <p className="mb-3 text-sm text-muted">{conv.topic}</p>}
      <div className="mb-2 flex items-center justify-between">
        <span className="font-mono text-[11px] tracking-wide text-muted uppercase">{list.length} members</span>
        {conv.kind === "channel" && <button onClick={onAdd} className="flex items-center gap-1 text-sm text-teal"><Users size={14} />Add people</button>}
      </div>
      <ul className="space-y-1">
        {list.map((u) => (
          <li key={u.id} className="flex items-center gap-3 py-1">
            <Avatar name={u.name} id={u.id} url={u.avatar_url} size={34} round online={u.online} />
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-medium">{u.name}</span>
              <span className="block text-xs text-muted">{u.online ? "online" : lastSeenText(lastSeen[u.id] ?? u.last_seen_at)}</span>
            </span>
            {u.role === "admin" && conv.kind === "channel" && <span className="font-mono text-[10.5px] text-muted uppercase">admin</span>}
          </li>
        ))}
      </ul>
    </Modal>
  );
}

function PinsModal({ cid, onClose, onOpenThread }: { cid: number; onClose: () => void; onOpenThread: (id: number) => void }) {
  const slug = useStore((s) => s.ws!.slug);
  const [list, setList] = useState<Message[] | null>(null);
  useEffect(() => { api<Message[]>(`/w/${slug}/conversations/${cid}/pins/`).then(setList); }, [slug, cid]);
  return (
    <Modal title="Pinned messages" onClose={onClose} wide>
      {list?.length === 0 && <p className="text-sm text-muted">Nothing is pinned. Open a message's menu and choose Pin to keep it here.</p>}
      <div className="-mx-5">{list?.map((m) => <MessageItem key={m.id} m={m} compact={false} onOpenThread={(mid) => { onClose(); onOpenThread(mid); }} />)}</div>
    </Modal>
  );
}
