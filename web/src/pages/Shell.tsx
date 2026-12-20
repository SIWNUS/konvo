import { AtSign, Hash, Lock, LogOut, ShieldCheck, Megaphone, MessageCircle, MessagesSquare, Moon, PenSquare, Search, Settings, TextSearch, Sun, Users, WifiOff } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { NavLink, Outlet, useLocation, useMatch, useNavigate, useParams } from "react-router-dom";
import { BrowseChannelsModal, NewChannelModal, NewDmModal, PeopleModal, ProfileModal } from "../components/Modals";
import QuickSwitcher from "../components/QuickSwitcher";
import { typingText, useTypingNames } from "../components/Typing";
import { Avatar, formatListTime, Kbd } from "../components/ui";
import { PRODUCT_NAME } from "../lib/config";
import { plainText } from "../lib/richtext";
import { conversationTitle, nameOf, openWorkspace, signOut, useStore } from "../lib/store";
import type { Conversation } from "../lib/types";

export type ModalName = "channel" | "browse" | "dm" | "people" | "profile" | "switcher" | null;
type Filter = "all" | "unread" | "channels" | "people";

export default function Shell() {
  const { slug } = useParams();
  const nav = useNavigate();
  const loc = useLocation();
  const ws = useStore((s) => s.ws);
  const [error, setError] = useState("");
  const [modal, setModal] = useState<ModalName>(null);
  const inConversation = !!useMatch("/w/:slug/c/:cid/*");

  useEffect(() => {
    if (!slug) return;
    openWorkspace(slug).catch(() => setError("You don't have access to this workspace."));
  }, [slug]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") { e.preventDefault(); setModal("switcher"); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    if (typeof Notification !== "undefined" && Notification.permission === "default") {
      const ask = () => { Notification.requestPermission(); window.removeEventListener("click", ask); };
      window.addEventListener("click", ask);
      return () => window.removeEventListener("click", ask);
    }
  }, []);

  if (error) {
    return (
      <div className="grid h-full place-items-center text-center">
        <div><p className="text-muted">{error}</p><button className="mt-3 text-teal underline" onClick={() => nav("/")}>Go to your workspaces</button></div>
      </div>
    );
  }
  if (!ws || ws.slug !== slug) return <div className="grid h-full place-items-center font-mono text-xs text-faint">loading {PRODUCT_NAME}…</div>;

  const atList = loc.pathname.replace(/\/$/, "") === `/w/${slug}`;
  return (
    <div className="flex h-full overflow-hidden">
      <Rail open={setModal} />
      <div className={`${atList ? "flex" : "hidden"} min-w-0 flex-1 md:flex md:w-[340px] md:flex-none md:border-r md:border-line`}>
        <ChatList open={setModal} />
      </div>
      <main className={`${atList ? "hidden" : "flex"} min-w-0 flex-1 pb-[calc(56px+env(safe-area-inset-bottom))] md:flex md:pb-0 ${inConversation ? "pb-0" : ""}`}>
        <Outlet context={{ openModal: setModal }} />
      </main>
      {!inConversation && <MobileTabs />}
      {modal === "channel" && <NewChannelModal onClose={() => setModal(null)} />}
      {modal === "browse" && <BrowseChannelsModal onClose={() => setModal(null)} />}
      {modal === "dm" && <NewDmModal onClose={() => setModal(null)} />}
      {modal === "people" && <PeopleModal onClose={() => setModal(null)} />}
      {modal === "profile" && <ProfileModal onClose={() => setModal(null)} />}
      {modal === "switcher" && <QuickSwitcher onClose={() => setModal(null)} />}
    </div>
  );
}

function useMentionTotal() {
  return useStore((s) => Object.values(s.conversations).reduce((n, c) => n + c.mention_count, 0));
}

function Rail({ open }: { open: (m: ModalName) => void }) {
  const ws = useStore((s) => s.ws!);
  const me = useStore((s) => s.me!);
  const connection = useStore((s) => s.connection);
  const mentions = useMentionTotal();
  const nav = useNavigate();
  const [menu, setMenu] = useState(false);
  const [dark, setDark] = useState(document.documentElement.classList.contains("dark"));

  function toggleTheme() {
    const next = !dark;
    setDark(next);
    document.documentElement.classList.toggle("dark", next);
    localStorage.setItem("konvo.theme", next ? "dark" : "light");
  }

  const isManager = ws.role === "owner" || ws.role === "admin";
  return (
    <nav className="hidden w-[68px] shrink-0 flex-col items-center bg-rail py-3 text-white/70 md:flex" aria-label="Workspace">
      <button onClick={() => nav("/")} title={`${ws.name} · switch workspace`}
        className="mb-4 grid h-10 w-10 place-items-center rounded-xl bg-teal font-display text-lg font-semibold text-white dark:text-paper">
        {ws.name[0]}
      </button>
      <RailLink to={`/w/${ws.slug}`} end label="Chats"><MessageCircle size={21} /></RailLink>
      <RailLink to={`/w/${ws.slug}/threads`} label="Threads"><MessagesSquare size={21} /></RailLink>
      <RailLink to={`/w/${ws.slug}/mentions`} label="Mentions" badge={mentions}><AtSign size={21} /></RailLink>
      <RailLink to={`/w/${ws.slug}/ask`} label="Ask"><TextSearch size={21} /></RailLink>
      <RailLink to={`/w/${ws.slug}/search`} label="Search"><Search size={21} /></RailLink>
      <div className="mt-auto flex flex-col items-center gap-1">
        {connection !== "open" && <span title="Reconnecting…" className="mb-1 text-marigold-fill"><WifiOff size={16} /></span>}
        <button onClick={toggleTheme} className="rounded-lg p-2.5 hover:bg-white/10 hover:text-white" aria-label={dark ? "Use light theme" : "Use dark theme"}>
          {dark ? <Sun size={19} /> : <Moon size={19} />}
        </button>
        <div className="relative">
          <button onClick={() => setMenu(!menu)} className="rounded-xl p-1 hover:bg-white/10" aria-label="Your account">
            <Avatar name={me.name} id={me.id} url={me.avatar_url} size={34} />
          </button>
          {menu && (
            <div className="absolute bottom-0 left-full z-40 ml-2 w-60 rounded-xl border border-line bg-surface py-1 text-ink shadow-xl shadow-ink/20" onMouseLeave={() => setMenu(false)}>
              <div className="border-b border-line px-4 py-2.5">
                <div className="font-semibold">{me.name}</div>
                <div className="truncate text-xs text-muted">{me.email}</div>
              </div>
              <MenuBtn onClick={() => { open("profile"); setMenu(false); }}><Settings size={15} />Profile</MenuBtn>
              <MenuBtn onClick={() => nav("/account")}><ShieldCheck size={15} />Account and security</MenuBtn>
              <MenuBtn onClick={() => { open("people"); setMenu(false); }}><Users size={15} />{isManager ? "People and workspace settings" : "People"}</MenuBtn>
              <MenuBtn onClick={() => nav("/")}><Hash size={15} />Switch workspace</MenuBtn>
              <MenuBtn onClick={() => signOut().then(() => nav("/login"))}><LogOut size={15} />Sign out</MenuBtn>
            </div>
          )}
        </div>
      </div>
    </nav>
  );
}

function RailLink({ to, label, children, badge, end }: { to: string; label: string; children: React.ReactNode; badge?: number; end?: boolean }) {
  return (
    <NavLink to={to} end={end} title={label} aria-label={label}
      className={({ isActive }) => `relative mb-1 flex w-14 flex-col items-center gap-0.5 rounded-xl py-2 text-[10.5px] ${isActive ? "bg-white/12 text-white" : "hover:bg-white/8 hover:text-white"}`}>
      {children}
      <span>{label}</span>
      {!!badge && <span className="absolute top-1 right-2.5 min-w-4 rounded-full bg-marigold-fill px-1 text-center font-mono text-[10px] leading-4 font-medium text-rail">{badge}</span>}
    </NavLink>
  );
}

function MenuBtn({ children, onClick }: { children: React.ReactNode; onClick: () => void }) {
  return <button onClick={onClick} className="flex w-full items-center gap-2.5 px-4 py-2 text-left text-sm hover:bg-sunk">{children}</button>;
}

function MobileTabs() {
  const ws = useStore((s) => s.ws!);
  const mentions = useMentionTotal();
  const tab = (to: string, label: string, icon: React.ReactNode, end = false, badge = 0) => (
    <NavLink to={to} end={end} className={({ isActive }) => `relative flex flex-1 flex-col items-center gap-0.5 py-2 text-[11px] ${isActive ? "text-teal" : "text-muted"}`}>
      {icon}{label}
      {!!badge && <span className="absolute top-1 left-1/2 ml-2 rounded-full bg-marigold-fill px-1.5 font-mono text-[10px] text-rail">{badge}</span>}
    </NavLink>
  );
  return (
    <nav className="fixed inset-x-0 bottom-0 z-20 flex border-t border-line bg-surface pb-[env(safe-area-inset-bottom)] md:hidden" aria-label="Sections">
      {tab(`/w/${ws.slug}`, "Chats", <MessageCircle size={21} />, true)}
      {tab(`/w/${ws.slug}/threads`, "Threads", <MessagesSquare size={21} />)}
      {tab(`/w/${ws.slug}/mentions`, "Mentions", <AtSign size={21} />, false, mentions)}
      {tab(`/w/${ws.slug}/ask`, "Ask", <TextSearch size={21} />)}
    </nav>
  );
}

function ChatList({ open }: { open: (m: ModalName) => void }) {
  const ws = useStore((s) => s.ws!);
  const conversations = useStore((s) => s.conversations);
  const [filter, setFilter] = useState<Filter>(() => (sessionStorage.getItem("konvo.filter") as Filter) || "all");
  const [newMenu, setNewMenu] = useState(false);
  const nav = useNavigate();

  useEffect(() => { sessionStorage.setItem("konvo.filter", filter); }, [filter]);

  const { starred, rest, unreadTotal } = useMemo(() => {
    const all = Object.values(conversations).filter((c) => !c.is_archived);
    const byRecent = (a: Conversation, b: Conversation) =>
      (b.last_message?.created_at ?? b.last_message_at ?? "").localeCompare(a.last_message?.created_at ?? a.last_message_at ?? "");
    const pass = (c: Conversation) =>
      filter === "all" || (filter === "unread" && (c.unread > 0 || c.mention_count > 0)) ||
      (filter === "channels" && c.kind === "channel") || (filter === "people" && c.kind === "dm");
    const shown = all.filter(pass).sort(byRecent);
    return { starred: shown.filter((c) => c.is_starred), rest: shown.filter((c) => !c.is_starred),
             unreadTotal: all.reduce((n, c) => n + (c.kind === "dm" ? c.unread : c.mention_count), 0) };
  }, [conversations, filter]);

  useEffect(() => {
    document.title = unreadTotal ? `(${unreadTotal}) ${ws.name} · ${PRODUCT_NAME}` : `${ws.name} · ${PRODUCT_NAME}`;
  }, [unreadTotal, ws.name]);

  return (
    <section className="flex w-full flex-col bg-surface pb-[calc(56px+env(safe-area-inset-bottom))] md:pb-0" aria-label="Chats">
      <header className="flex h-14 shrink-0 items-center gap-2 px-4">
        <button onClick={() => nav("/")} className="grid h-8 w-8 place-items-center rounded-lg bg-teal font-display font-semibold text-white md:hidden dark:text-paper">{ws.name[0]}</button>
        <h1 className="truncate font-display text-[20px] font-semibold tracking-tight">{ws.name}</h1>
        <div className="relative ml-auto">
          <button onClick={() => setNewMenu(!newMenu)} className="rounded-lg p-2 text-muted hover:bg-sunk hover:text-ink" aria-label="New conversation" title="New conversation">
            <PenSquare size={19} />
          </button>
          {newMenu && (
            <div className="absolute top-10 right-0 z-30 w-52 rounded-xl border border-line bg-surface py-1 shadow-lg shadow-ink/10" onMouseLeave={() => setNewMenu(false)}>
              <MenuBtn onClick={() => { open("dm"); setNewMenu(false); }}><MessageCircle size={15} />New message</MenuBtn>
              <MenuBtn onClick={() => { open("channel"); setNewMenu(false); }}><Hash size={15} />Create a channel</MenuBtn>
              <MenuBtn onClick={() => { open("browse"); setNewMenu(false); }}><Search size={15} />Browse channels</MenuBtn>
            </div>
          )}
        </div>
      </header>
      <div className="px-3">
        <button onClick={() => open("switcher")} className="flex w-full items-center gap-2 rounded-lg bg-sunk px-3 py-2 text-left text-sm text-faint">
          <Search size={15} />Jump to a chat or person<span className="ml-auto hidden md:inline"><Kbd>Ctrl K</Kbd></span>
        </button>
        <div className="mt-2.5 mb-1 flex gap-1.5" role="tablist" aria-label="Filter chats">
          {(["all", "unread", "channels", "people"] as Filter[]).map((f) => (
            <button key={f} role="tab" aria-selected={filter === f} onClick={() => setFilter(f)}
              className={`rounded-full px-3 py-1 text-[13px] capitalize transition-colors ${filter === f ? "bg-teal-wash font-medium text-teal" : "text-muted hover:bg-sunk"}`}>
              {f}
            </button>
          ))}
        </div>
      </div>
      <div className="scroll-thin min-h-0 flex-1 overflow-y-auto px-1.5 pt-1">
        {starred.length > 0 && <>
          <div className="px-3 pt-2 pb-1 font-mono text-[10.5px] tracking-wide text-faint uppercase">Starred</div>
          {starred.map((c) => <ChatRow key={c.id} c={c} />)}
          <div className="mx-3 my-1.5 h-px bg-line" />
        </>}
        {rest.map((c) => <ChatRow key={c.id} c={c} />)}
        {starred.length + rest.length === 0 && (
          <div className="px-6 py-10 text-center text-sm text-muted">
            {filter === "unread" ? "You're all caught up." : "Nothing here yet."}
            <button onClick={() => open(filter === "channels" ? "browse" : "dm")} className="mt-2 block w-full text-teal">
              {filter === "channels" ? "Browse channels" : "Start a conversation"}
            </button>
          </div>
        )}
      </div>
    </section>
  );
}

function ChatRow({ c }: { c: Conversation }) {
  const slug = useStore((s) => s.ws!.slug);
  const meId = useStore((s) => s.me!.id);
  const online = useStore((s) => s.online);
  const typing = typingText(useTypingNames(c.id));
  const lm = c.last_message;
  const other = c.dm_users?.[0];
  const oneToOne = c.kind === "dm" && (c.dm_users?.length ?? 0) === 1;
  const muted = c.notify === "none";

  let preview = "No messages yet";
  if (lm) {
    const who = lm.kind === "system" ? "" : lm.author_id === meId ? "You: " : c.kind === "channel" || !oneToOne ? `${lm.author_name?.split(" ")[0]}: ` : "";
    const text = lm.deleted ? "Message deleted" : plainText(lm.body, nameOf) || (lm.has_attachment ? "Sent an attachment" : "");
    preview = who + text;
  }
  const hasUnread = c.unread > 0 || c.mention_count > 0;

  return (
    <NavLink to={`/w/${slug}/c/${c.id}`}
      className={({ isActive }) => `flex items-center gap-3 rounded-xl px-2.5 py-2 ${isActive ? "bg-teal-wash" : "hover:bg-sunk"}`}>
      {c.kind === "channel" ? (
        <span className="grid h-11 w-11 shrink-0 place-items-center rounded-[13px] bg-sunk text-muted">
          {c.posting_restricted ? <Megaphone size={19} /> : c.is_private ? <Lock size={18} /> : <span className="font-display text-xl font-semibold">#</span>}
        </span>
      ) : other && !oneToOne ? (
        <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-sunk text-muted"><Users size={19} /></span>
      ) : other ? (
        <Avatar name={other.name} id={other.id} url={other.avatar_url} size={44} round online={online.has(other.id)} />
      ) : <Avatar name="You" id={meId} size={44} round />}
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline gap-2">
          <span className={`truncate ${hasUnread ? "font-semibold" : "font-medium"}`}>{conversationTitle(c)}</span>
          {lm && <span className={`ml-auto shrink-0 font-mono text-[11px] ${hasUnread && !muted ? "text-teal" : "text-faint"}`}>{formatListTime(lm.created_at)}</span>}
        </div>
        <div className="flex items-center gap-2">
          <span className={`truncate text-[13.5px] ${typing ? "text-teal" : hasUnread ? "text-ink" : "text-muted"}`}>{typing || preview}</span>
          <span className="ml-auto flex shrink-0 items-center gap-1">
            {c.mention_count > 0 && <span className="grid h-5 w-5 place-items-center rounded-full bg-marigold-fill font-mono text-[11px] font-semibold text-rail" aria-label={`${c.mention_count} mentions`}>@</span>}
            {c.unread > 0 && (
              <span className={`min-w-5 rounded-full px-1.5 text-center font-mono text-[11px] leading-5 font-medium ${muted ? "bg-line text-muted" : "bg-teal text-white dark:text-paper"}`}>
                {c.unread > 99 ? "99+" : c.unread}
              </span>
            )}
          </span>
        </div>
      </div>
    </NavLink>
  );
}
