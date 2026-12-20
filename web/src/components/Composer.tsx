import { Languages, Mic, Paperclip, PenLine, SendHorizontal, Smile, Square, Trash2, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "../lib/api";
import { decodeMentions, encodeMentions } from "../lib/richtext";
import { ai, nameOf, sendMessage, sendTyping, uploadFile, useStore } from "../lib/store";
import type { Attachment, Message, UserBrief } from "../lib/types";
import EmojiPicker from "./EmojiPicker";
import { QuoteBlock } from "./MessageItem";
import { Avatar, formatDuration, formatSize } from "./ui";

type Candidate = UserBrief & { special?: boolean };
const SPECIAL: Candidate[] = [
  { id: -1, name: "channel", avatar_url: "", special: true },
  { id: -2, name: "here", avatar_url: "", special: true },
];
const REWRITES = [["polish", "Fix grammar and clarity"], ["shorter", "Make it shorter"], ["formal", "More formal"], ["friendly", "Friendlier"]] as const;
const LANGS = [["en", "English"], ["ta", "Tamil"], ["hi", "Hindi"], ["te", "Telugu"], ["kn", "Kannada"], ["ml", "Malayalam"]] as const;

export default function Composer({ conversationId, parentId = null, placeholder, disabledReason, quote, onClearQuote, suggest }: {
  conversationId: number; parentId?: number | null; placeholder: string; disabledReason?: string;
  quote?: Message | null; onClearQuote?: () => void; suggest?: boolean;
}) {
  const slug = useStore((s) => s.ws?.slug);
  const isChannel = useStore((s) => s.conversations[conversationId]?.kind === "channel");
  const aiOn = useStore((s) => !!s.ai?.available);
  const draftKey = `draft:${conversationId}:${parentId ?? ""}`;
  const [text, setText] = useState(() => sessionStorage.getItem(draftKey) ?? "");
  const [picked] = useState(() => new Map<string, number>());
  const [people, setPeople] = useState<UserBrief[]>([]);
  const [query, setQuery] = useState<string | null>(null);
  const [sel, setSel] = useState(0);
  const [files, setFiles] = useState<(Attachment & { uploading?: boolean })[]>([]);
  const [alsoInChannel, setAlsoInChannel] = useState(false);
  const [error, setError] = useState("");
  const [emoji, setEmoji] = useState(false);
  const [rewriteMenu, setRewriteMenu] = useState(false);
  const [busy, setBusy] = useState(false);
  const [undo, setUndo] = useState<string | null>(null);
  const [replies, setReplies] = useState<string[] | null>(null);
  const [recording, setRecording] = useState<{ rec: MediaRecorder; started: number } | null>(null);
  const [, tick] = useState(0);
  const ta = useRef<HTMLTextAreaElement>(null);
  const lastTyping = useRef(0);

  useEffect(() => {
    api<UserBrief[]>(`/w/${slug}/conversations/${conversationId}/members/`).then(setPeople).catch(() => {});
  }, [slug, conversationId]);
  useEffect(() => { sessionStorage.setItem(draftKey, text); }, [draftKey, text]);
  useEffect(() => {
    const el = ta.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 220)}px`;
  }, [text]);
  useEffect(() => { if (quote) ta.current?.focus(); }, [quote]);
  useEffect(() => { setReplies(null); }, [conversationId, suggest]);
  useEffect(() => {
    if (!recording) return;
    const t = window.setInterval(() => tick((n) => n + 1), 500);
    return () => window.clearInterval(t);
  }, [recording]);

  const candidates = useMemo(() => {
    if (query === null) return [];
    const q = query.toLowerCase();
    const pool: Candidate[] = [...people, ...(isChannel ? SPECIAL : [])];
    // Names that start with what you typed first, then any word that does, then anywhere.
    const rank = (n: string) => (n.startsWith(q) ? 0 : n.split(/\s+/).some((w) => w.startsWith(q)) ? 1 : 2);
    return pool.map((p) => ({ p, n: p.name.toLowerCase() })).filter((x) => x.n.includes(q))
      .sort((a, b) => rank(a.n) - rank(b.n)).map((x) => x.p).slice(0, 6);
  }, [query, people, isChannel]);

  function onChange(v: string) {
    setText(v);
    setUndo(null);
    const caret = ta.current?.selectionStart ?? v.length;
    const m = /(^|\s)@([\w.-]*)$/.exec(v.slice(0, caret));
    setQuery(m ? m[2] : null);
    setSel(0);
    if (Date.now() - lastTyping.current > 3000 && v.trim()) {
      lastTyping.current = Date.now();
      sendTyping(conversationId, parentId);
    }
  }

  function insert(str: string) {
    const el = ta.current!;
    const start = el.selectionStart ?? text.length;
    const next = text.slice(0, start) + str + text.slice(el.selectionEnd ?? start);
    setText(next);
    requestAnimationFrame(() => { el.focus(); el.setSelectionRange(start + str.length, start + str.length); });
  }

  function choose(c: Candidate) {
    const el = ta.current!;
    const caret = el.selectionStart;
    const before = text.slice(0, caret).replace(/@([\w.-]*)$/, `@${c.name} `);
    if (!c.special) picked.set(c.name, c.id);
    setText(before + text.slice(caret));
    setQuery(null);
    requestAnimationFrame(() => { el.focus(); el.setSelectionRange(before.length, before.length); });
  }

  async function addFiles(list: FileList | File[]) {
    setError("");
    for (const f of Array.from(list).slice(0, 10)) {
      const temp = { id: -Math.random(), name: f.name, size: f.size, content_type: f.type, is_image: false, uploading: true };
      setFiles((x) => [...x, temp]);
      try {
        const att = await uploadFile(f);
        setFiles((x) => x.map((a) => (a.id === temp.id ? att : a)));
      } catch (e) {
        setFiles((x) => x.filter((a) => a.id !== temp.id));
        setError((e as Error).message);
      }
    }
  }

  async function submit(override?: string, attachments?: Attachment[]) {
    const body = override ?? encodeMentions(text.trim(), picked);
    const ready = attachments ?? files.filter((f) => !f.uploading);
    if ((!body && ready.length === 0) || (!attachments && files.some((f) => f.uploading))) return;
    if (override === undefined) {
      setText(""); setFiles([]); sessionStorage.removeItem(draftKey);
    }
    setError(""); setUndo(null); setReplies(null);
    const q = quote;
    onClearQuote?.();
    try {
      await sendMessage(conversationId, body, { parentId, attachments: ready, alsoInChannel, quote: q });
    } catch (e) {
      setError((e as Error).message);
    }
  }

  async function rewrite(mode: string, language = "") {
    setRewriteMenu(false);
    if (!text.trim()) return;
    setBusy(true); setError("");
    try {
      const wire = encodeMentions(text.trim(), picked);
      const { text: out } = await ai.rewrite(wire, mode, language);
      setUndo(text);
      setText(decodeMentions(out, nameOf).text);
    } catch (e) { setError((e as Error).message); }
    setBusy(false);
  }

  async function loadReplies() {
    setBusy(true); setError("");
    try { setReplies((await ai.replies(conversationId)).replies); } catch (e) { setError((e as Error).message); }
    setBusy(false);
  }

  async function startRecording() {
    setError("");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const rec = new MediaRecorder(stream);
      const chunks: Blob[] = [];
      rec.ondataavailable = (e) => chunks.push(e.data);
      rec.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        if ((rec as MediaRecorder & { cancelled?: boolean }).cancelled || !chunks.length) return;
        const type = rec.mimeType.split(";")[0] || "audio/webm";
        const file = new File(chunks, `Voice note.${type.includes("mp4") ? "m4a" : "webm"}`, { type });
        try { await submit("", [await uploadFile(file)]); } catch (e) { setError((e as Error).message); }
      };
      rec.start();
      setRecording({ rec, started: Date.now() });
    } catch {
      setError("Microphone access was blocked. Allow it in your browser settings to send voice notes.");
    }
  }

  function stopRecording(send: boolean) {
    if (!recording) return;
    (recording.rec as MediaRecorder & { cancelled?: boolean }).cancelled = !send;
    recording.rec.stop();
    setRecording(null);
  }

  function onKeyDown(e: React.KeyboardEvent) {
    if (candidates.length) {
      if (e.key === "ArrowDown") { e.preventDefault(); setSel((s) => (s + 1) % candidates.length); return; }
      if (e.key === "ArrowUp") { e.preventDefault(); setSel((s) => (s - 1 + candidates.length) % candidates.length); return; }
      if (e.key === "Enter" || e.key === "Tab") { e.preventDefault(); choose(candidates[sel]); return; }
      if (e.key === "Escape") { setQuery(null); return; }
    }
    if (e.key === "Escape" && quote) { onClearQuote?.(); return; }
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); submit(); }
  }

  if (disabledReason) {
    return <div className="mx-4 mb-4 rounded-xl border border-dashed border-line p-3 text-center text-sm text-muted">{disabledReason}</div>;
  }

  const hasContent = !!text.trim() || files.length > 0;
  return (
    <div className="relative px-3 pb-3 md:px-5 md:pb-4"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => { e.preventDefault(); if (e.dataTransfer.files.length) addFiles(e.dataTransfer.files); }}>

      {(replies || (suggest && aiOn && !text)) && (
        <div className="mb-2 flex flex-wrap gap-1.5">
          {replies ? (
            replies.length ? replies.map((r) => (
              <button key={r} onClick={() => submit(r, [])} className="rounded-full border border-teal/40 bg-surface px-3 py-1 text-[13px] text-teal hover:bg-teal-wash">{r}</button>
            )) : <span className="font-mono text-[11px] text-faint">no suggestions</span>
          ) : (
            <button onClick={loadReplies} disabled={busy} className="rounded-full border border-dashed border-line px-3 py-1 text-[13px] text-muted hover:border-teal hover:text-teal">
              {busy ? "Thinking…" : "Suggest replies"}
            </button>
          )}
        </div>
      )}

      {candidates.length > 0 && (
        <div className="absolute bottom-full left-4 z-20 mb-1 w-72 overflow-hidden rounded-xl border border-line bg-surface shadow-lg shadow-ink/10">
          {candidates.map((c, i) => (
            <button key={c.id} onMouseDown={(e) => { e.preventDefault(); choose(c); }}
              className={`flex w-full items-center gap-2 px-3 py-2 text-left text-sm ${i === sel ? "bg-teal-wash" : ""}`}>
              {c.special ? <span className="grid h-6 w-6 place-items-center rounded-md bg-marigold-wash font-mono text-xs text-marigold">@</span>
                : <Avatar name={c.name} id={c.id} url={c.avatar_url} size={24} />}
              <span className="font-medium">{c.special ? `@${c.name}` : c.name}</span>
              {c.special && <span className="text-xs text-muted">{c.name === "here" ? "everyone online" : "everyone in channel"}</span>}
            </button>
          ))}
        </div>
      )}

      <div className="rounded-2xl border border-line bg-surface transition-colors focus-within:border-teal">
        {quote && (
          <div className="flex items-start gap-2 px-2 pt-2">
            <div className="min-w-0 flex-1"><QuoteBlock q={{ id: quote.id, author: quote.author, parent_id: quote.parent_id, body: quote.body,
              deleted: quote.deleted, has_attachment: quote.attachments.length > 0 }} compact /></div>
            <button onClick={onClearQuote} className="rounded p-1 text-muted hover:bg-sunk" aria-label="Cancel reply"><X size={15} /></button>
          </div>
        )}
        {files.length > 0 && (
          <div className="flex flex-wrap gap-2 px-2 pt-2">
            {files.map((f) => (
              <div key={f.id} className="flex items-center gap-2 rounded-lg bg-sunk px-2 py-1 text-xs">
                <span className="max-w-40 truncate">{f.name}</span>
                <span className="font-mono text-faint">{f.uploading ? "uploading" : formatSize(f.size)}</span>
                <button onClick={() => setFiles((x) => x.filter((a) => a.id !== f.id))} aria-label={`Remove ${f.name}`}><X size={12} /></button>
              </div>
            ))}
          </div>
        )}

        {recording ? (
          <div className="flex items-center gap-3 px-3 py-3">
            <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-danger" />
            <span className="font-mono text-sm">{formatDuration((Date.now() - recording.started) / 1000)}</span>
            <span className="text-sm text-muted">Recording voice note</span>
            <button onClick={() => stopRecording(false)} className="ml-auto rounded-md p-1.5 text-muted hover:bg-sunk" aria-label="Discard voice note"><Trash2 size={18} /></button>
            <button onClick={() => stopRecording(true)} className="grid h-9 w-9 place-items-center rounded-full bg-teal text-white dark:text-paper" aria-label="Send voice note"><Square size={14} fill="currentColor" /></button>
          </div>
        ) : (
          <>
            <textarea ref={ta} value={text} rows={1} placeholder={placeholder} aria-label={placeholder}
              onChange={(e) => onChange(e.target.value)} onKeyDown={onKeyDown}
              onPaste={(e) => { if (e.clipboardData.files.length) { e.preventDefault(); addFiles(e.clipboardData.files); } }}
              className={`block w-full resize-none bg-transparent px-3.5 pt-3 pb-1 focus-visible:outline-none text-[15px] outline-none placeholder:text-faint ${busy ? "opacity-50" : ""}`} />
            <div className="relative flex items-center gap-0.5 px-1.5 pb-1.5">
              <label className="cursor-pointer rounded-lg p-2 text-muted hover:bg-sunk hover:text-ink" title="Attach files">
                <Paperclip size={18} />
                <input type="file" multiple hidden onChange={(e) => { if (e.target.files) addFiles(e.target.files); e.target.value = ""; }} />
              </label>
              <button onClick={() => setEmoji(!emoji)} className="rounded-lg p-2 text-muted hover:bg-sunk hover:text-ink" aria-label="Emoji"><Smile size={18} /></button>
              {aiOn && (
                <button onClick={() => setRewriteMenu(!rewriteMenu)} disabled={!text.trim() || busy}
                  className="flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-[13px] text-muted hover:bg-sunk hover:text-ink disabled:opacity-40"
                  title="Rewrite or translate your draft">
                  <PenLine size={16} /><span className="hidden sm:inline">{busy ? "Rewriting…" : "Rewrite"}</span>
                </button>
              )}
              {undo !== null && (
                <button onClick={() => { setText(undo); setUndo(null); }} className="rounded-lg px-2 py-1.5 text-[13px] text-teal hover:bg-teal-wash">Undo</button>
              )}
              {parentId !== null && (
                <label className="ml-1 flex items-center gap-1.5 text-[12.5px] text-muted">
                  <input type="checkbox" className="accent-[var(--teal)]" checked={alsoInChannel} onChange={(e) => setAlsoInChannel(e.target.checked)} />
                  Also send to channel
                </label>
              )}
              <div className="ml-auto" />
              {hasContent || parentId !== null || typeof MediaRecorder === "undefined" ? (
                <button onClick={() => submit()} aria-label="Send" disabled={!hasContent}
                  className="grid h-9 w-9 place-items-center rounded-full bg-teal text-white transition-opacity disabled:opacity-30 dark:text-paper">
                  <SendHorizontal size={17} />
                </button>
              ) : (
                <button onClick={startRecording} aria-label="Record a voice note" title="Record a voice note"
                  className="grid h-9 w-9 place-items-center rounded-full text-muted hover:bg-sunk hover:text-ink">
                  <Mic size={19} />
                </button>
              )}

              {emoji && <EmojiPicker className="absolute bottom-12 left-1" onClose={() => setEmoji(false)} onPick={(e) => { insert(e); setEmoji(false); }} />}
              {rewriteMenu && (
                <div className="absolute bottom-12 left-16 z-30 w-56 rounded-xl border border-line bg-surface py-1 shadow-lg shadow-ink/10" onMouseLeave={() => setRewriteMenu(false)}>
                  {REWRITES.map(([mode, label]) => (
                    <button key={mode} onClick={() => rewrite(mode)} className="block w-full px-3 py-1.5 text-left text-sm hover:bg-sunk">{label}</button>
                  ))}
                  <div className="mt-1 flex items-center gap-1.5 border-t border-line px-3 pt-2 pb-1 font-mono text-[10px] tracking-wide text-faint uppercase"><Languages size={12} />Translate to</div>
                  <div className="grid grid-cols-2 px-1">
                    {LANGS.map(([code, label]) => (
                      <button key={code} onClick={() => rewrite("translate", code)} className="rounded-md px-2 py-1 text-left text-sm hover:bg-sunk">{label}</button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </>
        )}
      </div>
      {error && <p className="mt-1 px-1 text-xs text-danger" role="alert">{error}</p>}
    </div>
  );
}
