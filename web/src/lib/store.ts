import { create } from "zustand";
import { api } from "./api";
import { realtime } from "./socket";
import { tokenStore } from "./storage";
import type { Attachment, Citation, Conversation, Me, Member, Message, Quote, Workspace } from "./types";

type MsgList = { items: Message[]; hasMore: boolean; loading: boolean };
type Thread = { root: Message; replies: Message[]; following: boolean };
type Typing = Record<number, { name: string; until: number; threadId: number | null }>;

type State = {
  me: Me | null;
  workspaces: Workspace[];
  ws: Workspace | null;
  conversations: Record<number, Conversation>;
  members: Member[];
  messages: Record<number, MsgList>;
  threads: Record<number, Thread>;
  typing: Record<number, Typing>;
  online: Set<number>;
  lastSeen: Record<number, string | null>;
  ai: { available: boolean; configured: boolean; enabled: boolean; provider: string; model: string; source: "platform" | "own" | ""; semantic: boolean } | null;
  activeConversation: number | null;
  connection: "connecting" | "open" | "closed";
};

const initial: State = {
  me: null, workspaces: [], ws: null, conversations: {}, members: [], messages: {}, threads: {},
  typing: {}, online: new Set(), lastSeen: {}, ai: null, activeConversation: null, connection: "closed",
};

export const useStore = create<State>(() => ({ ...initial }));
const set = useStore.setState;
const get = useStore.getState;

const base = () => `/w/${get().ws!.slug}`;

// ── session ────────────────────────────────────────────────────────────
export async function loadSession() {
  const me = await api<Me>("/me/");
  const workspaces = await api<Workspace[]>("/workspaces/");
  set({ me, workspaces });
  realtime.start();
  return { me, workspaces };
}

export async function signOut() {
  try { await api("/auth/logout/", { method: "POST" }); } catch { /* already invalid */ }
  realtime.stop();
  tokenStore.clear();
  set({ ...initial, online: new Set() });
}

export async function refreshWorkspaces() {
  const workspaces = await api<Workspace[]>("/workspaces/");
  set({ workspaces });
  return workspaces;
}

// ── workspace ──────────────────────────────────────────────────────────
export async function openWorkspace(slug: string) {
  if (get().ws?.slug === slug) return;
  const ws = await api<Workspace>(`/w/${slug}/`);
  set({ ws, conversations: {}, members: [], messages: {}, threads: {}, typing: {}, ai: null });
  await Promise.all([loadConversations(), loadMembers(), loadPresence(), loadAiStatus()]);
}

export async function loadAiStatus() {
  try { set({ ai: await api(`${base()}/ai/status/`) }); } catch { set({ ai: null }); }
}

export async function loadConversations() {
  const list = await api<Conversation[]>(`${base()}/conversations/`);
  set({ conversations: Object.fromEntries(list.map((c) => [c.id, c])) });
}

export async function loadMembers() {
  const members = await api<Member[]>(`${base()}/members/`);
  set((s) => ({ members, lastSeen: { ...Object.fromEntries(members.map((m) => [m.user_id, m.last_seen_at])), ...s.lastSeen } }));
}

async function loadPresence() {
  const { online } = await api<{ online: number[] }>(`${base()}/presence/`);
  set({ online: new Set(online) });
}

export function upsertConversation(c: Conversation) {
  set((s) => ({ conversations: { ...s.conversations, [c.id]: { ...s.conversations[c.id], ...c } } }));
}

export function nameOf(id: number) {
  const s = get();
  if (s.me?.id === id) return s.me.name;
  return s.members.find((m) => m.user_id === id)?.name;
}

export function conversationTitle(c: Conversation) {
  if (c.kind === "channel") return c.name;
  return (c.dm_users ?? []).map((u) => u.name).join(", ") || "Just you";
}

// ── messages ───────────────────────────────────────────────────────────
export async function loadMessages(cid: number, older = false) {
  const cur = get().messages[cid];
  if (cur?.loading || (older && !cur?.hasMore) || (!older && cur)) return;
  set((s) => ({ messages: { ...s.messages, [cid]: { items: cur?.items ?? [], hasMore: cur?.hasMore ?? false, loading: true } } }));
  const q = older && cur?.items[0] ? `?before=${cur.items[0].id}` : "";
  try {
    const r = await api<{ messages: Message[]; has_more: boolean }>(`${base()}/conversations/${cid}/messages/${q}`);
    set((s) => {
      const existing = s.messages[cid]?.items ?? [];
      return { messages: { ...s.messages, [cid]: {
        items: older ? [...r.messages, ...existing] : mergeById(existing, r.messages),
        hasMore: r.has_more, loading: false,
      } } };
    });
  } catch (e) {
    set((s) => ({ messages: { ...s.messages, [cid]: { ...s.messages[cid], loading: false } } }));
    throw e;
  }
}

/** After a reconnect, pull anything we missed while offline. */
async function catchUp(cid: number) {
  const items = get().messages[cid]?.items.filter((m) => !m.pending);
  const last = items?.[items.length - 1];
  if (!last) return;
  const r = await api<{ messages: Message[] }>(`${base()}/conversations/${cid}/messages/?after=${last.id}&limit=100`);
  r.messages.forEach((m) => applyMessage(m));
}

function mergeById(a: Message[], b: Message[]) {
  const map = new Map(a.map((m) => [m.id, m]));
  b.forEach((m) => map.set(m.id, m));
  return [...map.values()].sort((x, y) => x.id - y.id);
}

function replaceIn(list: Message[], m: Message) {
  const i = list.findIndex((x) => x.id === m.id || (m.client_id && x.client_id === m.client_id));
  if (i === -1) return null;
  const next = list.slice();
  next[i] = m;
  return next;
}

function applyMessage(m: Message) {
  set((s) => {
    const out: Partial<State> = {};
    const inChannel = m.parent_id === null || m.also_in_channel;
    const list = s.messages[m.conversation_id];
    if (inChannel && list) {
      const replaced = replaceIn(list.items, m);
      out.messages = { ...s.messages, [m.conversation_id]: { ...list, items: replaced ?? [...list.items, m] } };
    }
    if (m.parent_id !== null && s.threads[m.parent_id]) {
      const t = s.threads[m.parent_id];
      const replaced = replaceIn(t.replies, m);
      out.threads = { ...s.threads, [m.parent_id]: { ...t, replies: replaced ?? [...t.replies, m] } };
    }
    const conv = s.conversations[m.conversation_id];
    if (conv && inChannel) {
      const mine = m.author?.id === s.me?.id;
      const watching = s.activeConversation === m.conversation_id && document.visibilityState === "visible";
      const preview = m.id > 0 || m.pending ? {
        id: m.id, author_id: m.author?.id ?? null, author_name: m.author?.name ?? null, kind: m.kind,
        body: m.deleted ? "" : m.body, deleted: m.deleted, has_attachment: m.attachments.length > 0, created_at: m.created_at,
      } : conv.last_message;
      const newer = !conv.last_message || m.id < 0 || m.id >= conv.last_message.id || conv.last_message.id < 0;
      out.conversations = { ...s.conversations, [conv.id]: {
        ...conv, last_message_at: m.created_at, last_message: newer ? preview : conv.last_message,
        unread: mine || watching || m.kind === "system" ? conv.unread : conv.unread + 1,
      } };
    }
    return out;
  });
}

function patchMessage(id: number, patch: (m: Message) => Message) {
  set((s) => {
    const messages = { ...s.messages };
    for (const [cid, list] of Object.entries(messages)) {
      if (list.items.some((m) => m.id === id)) {
        messages[+cid] = { ...list, items: list.items.map((m) => (m.id === id ? patch(m) : m)) };
      }
    }
    const threads = { ...s.threads };
    for (const [rid, t] of Object.entries(threads)) {
      if (t.root.id === id || t.replies.some((m) => m.id === id)) {
        threads[+rid] = { ...t, root: t.root.id === id ? patch(t.root) : t.root,
                          replies: t.replies.map((m) => (m.id === id ? patch(m) : m)) };
      }
    }
    return { messages, threads };
  });
}

export async function sendMessage(cid: number, body: string, opts: { parentId?: number | null;
  attachments?: Attachment[]; alsoInChannel?: boolean; quote?: Message | null } = {}) {
  const me = get().me!;
  const clientId = crypto.randomUUID();
  const optimistic: Message = {
    id: -Date.now(), conversation_id: cid, author: { id: me.id, name: me.name, avatar_url: me.avatar_url },
    kind: "user", body, parent_id: opts.parentId ?? null, also_in_channel: !!opts.alsoInChannel, reply_count: 0,
    last_reply_at: null, mentions_everyone: false, is_pinned: false, client_id: clientId,
    created_at: new Date().toISOString(), edited_at: null, deleted: false, reactions: [],
    attachments: opts.attachments ?? [], pending: true,
    quote: opts.quote ? toQuote(opts.quote) : null,
  };
  applyMessage(optimistic);
  const send = () => api<Message>(`${base()}/conversations/${cid}/messages/`, { method: "POST", json: {
    body, client_id: clientId, parent_id: opts.parentId ?? null,
    attachment_ids: (opts.attachments ?? []).map((a) => a.id), also_in_channel: !!opts.alsoInChannel,
    quote_id: opts.quote?.id ?? null,
  } });
  try {
    applyMessage(await send());
  } catch (e) {
    applyMessage({ ...optimistic, pending: false, failed: true });
    throw e;
  }
}

function toQuote(m: Message): Quote {
  return { id: m.id, author: m.author, parent_id: m.parent_id, body: m.body, deleted: m.deleted,
           has_attachment: m.attachments.length > 0 };
}

/** Resend a failed message with the same client_id, so it can never post twice. */
export async function retryMessage(m: Message) {
  applyMessage({ ...m, failed: false, pending: true });
  try {
    applyMessage(await api<Message>(`${base()}/conversations/${m.conversation_id}/messages/`, { method: "POST", json: {
      body: m.body, client_id: m.client_id, parent_id: m.parent_id,
      attachment_ids: m.attachments.map((a) => a.id), also_in_channel: m.also_in_channel, quote_id: m.quote?.id ?? null,
    } }));
  } catch {
    applyMessage({ ...m, pending: false, failed: true });
  }
}

export async function editMessage(id: number, body: string) {
  const m = await api<Message>(`${base()}/messages/${id}/`, { method: "PATCH", json: { body } });
  patchMessage(id, () => m);
}

export async function deleteMessage(id: number) {
  await api(`${base()}/messages/${id}/`, { method: "DELETE" });
  patchMessage(id, (m) => ({ ...m, deleted: true, body: "", attachments: [], reactions: [] }));
}

export async function react(id: number, emoji: string) {
  const m = await api<Message>(`${base()}/messages/${id}/reactions/`, { method: "POST", json: { emoji } });
  patchMessage(id, () => m);
}

export async function togglePin(id: number) {
  const { is_pinned } = await api<{ is_pinned: boolean }>(`${base()}/messages/${id}/pin/`, { method: "POST" });
  patchMessage(id, (m) => ({ ...m, is_pinned }));
}

export async function loadThread(rootId: number) {
  const t = await api<Thread>(`${base()}/messages/${rootId}/thread/`);
  set((s) => ({ threads: { ...s.threads, [rootId]: t } }));
  const conv = get().conversations[t.root.conversation_id];
  if (conv?.mention_count) loadConversations(); // the server cleared mentions inside this thread
}

export async function markRead(cid: number) {
  const s = get();
  const items = s.messages[cid]?.items.filter((m) => m.id > 0);
  const last = items?.[items.length - 1];
  const conv = s.conversations[cid];
  if (!last || !conv) return;
  if (conv.unread === 0 && conv.mention_count === 0 && (conv.last_read_message_id ?? 0) >= last.id) return;
  upsertConversation({ ...conv, unread: 0, mention_count: 0, last_read_message_id: last.id });
  await api(`${base()}/conversations/${cid}/read/`, { method: "POST", json: { message_id: last.id } });
}

export async function uploadFile(file: File) {
  const form = new FormData();
  form.append("file", file);
  return api<Attachment>(`${base()}/files/`, { method: "POST", body: form });
}

export function sendTyping(cid: number, threadId: number | null) {
  realtime.send({ type: "typing", conversation_id: cid, thread_id: threadId });
}

// ── realtime wiring ────────────────────────────────────────────────────
realtime.on("status", (status) => set({ connection: status }));
realtime.on("message.created", (m: Message) => {
  if (get().ws && m.conversation_id in get().conversations) applyMessage(m);
  else if (get().ws) loadConversations(); // a new DM or channel we were just added to
});
realtime.on("message.updated", (m: Message) => patchMessage(m.id, () => m));
realtime.on("thread.updated", (d: { root_id: number; reply_count: number; last_reply_at: string }) =>
  patchMessage(d.root_id, (m) => ({ ...m, reply_count: d.reply_count, last_reply_at: d.last_reply_at })));
realtime.on("conversation.updated", (c: Conversation) => {
  const cur = get().conversations[c.id];
  if (cur) upsertConversation({ ...cur, ...c, unread: cur.unread, mention_count: cur.mention_count });
});
realtime.on("typing", (d: { conversation_id: number; user_id: number; name: string; thread_id: number | null }) => {
  if (d.user_id === get().me?.id) return;
  set((s) => ({ typing: { ...s.typing, [d.conversation_id]: {
    ...s.typing[d.conversation_id], [d.user_id]: { name: d.name, until: Date.now() + 5000, threadId: d.thread_id },
  } } }));
});
realtime.on("presence", (d: { user_id: number; online: boolean; last_seen_at: string | null }) => set((s) => {
  const online = new Set(s.online);
  if (d.online) online.add(d.user_id); else online.delete(d.user_id);
  return { online, lastSeen: d.last_seen_at ? { ...s.lastSeen, [d.user_id]: d.last_seen_at } : s.lastSeen };
}));
realtime.on("read.receipt", (d: { conversation_id: number; user_id: number; message_id: number }) => {
  const conv = get().conversations[d.conversation_id];
  if (!conv || d.user_id === get().me?.id) return;
  upsertConversation({ ...conv, read_states: { ...conv.read_states, [d.user_id]: d.message_id } });
});
realtime.on("mention", (d: { message: Message; workspace_id: number }) => {
  const s = get();
  const conv = s.conversations[d.message.conversation_id];
  if (conv && s.activeConversation !== conv.id) upsertConversation({ ...conv, mention_count: conv.mention_count + 1 });
  notify(d.message);
});
realtime.on("read", (d: { conversation_id: number; message_id: number }) => {
  const conv = get().conversations[d.conversation_id];
  if (conv) upsertConversation({ ...conv, unread: 0, mention_count: 0, last_read_message_id: d.message_id });
});
realtime.on("resync", () => { if (get().ws) { loadConversations(); loadMembers(); } });
realtime.on("reconnected", async () => {
  if (!get().ws) return;
  await loadConversations();
  await Promise.all(Object.keys(get().messages).map((cid) => catchUp(+cid)));
});

function notify(m: Message) {
  if (typeof Notification === "undefined" || Notification.permission !== "granted") return;
  if (document.visibilityState === "visible") return;
  const text = m.body.replace(/<@(\d+)>/g, (_, id) => `@${nameOf(+id) ?? "someone"}`).slice(0, 140);
  new Notification(`${m.author?.name ?? "Someone"} mentioned you`, { body: text, tag: `m${m.id}` });
}

// ── AI assistant ───────────────────────────────────────────────────────
type Summary = { summary: string; citations: Citation[]; message_count: number; scope: string };

export const ai = {
  catchUp: (cid: number) => api<Summary>(`${base()}/ai/catch-up/${cid}/`, { method: "POST" }),
  thread: (mid: number) => api<Summary>(`${base()}/ai/thread-summary/${mid}/`, { method: "POST" }),
  ask: (question: string) => api<{ answer: string; citations: Citation[] }>(`${base()}/ai/ask/`, { method: "POST", json: { question } }),
  replies: (cid: number) => api<{ replies: string[] }>(`${base()}/ai/replies/${cid}/`, { method: "POST" }),
  rewrite: (text: string, mode: string, language = "") =>
    api<{ text: string }>(`${base()}/ai/rewrite/`, { method: "POST", json: { text, mode, language } }),
};
