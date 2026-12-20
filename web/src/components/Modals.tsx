import { Check, ChevronRight, Hash, Search } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "../lib/api";
import { loadAiStatus, loadMembers, upsertConversation, useStore } from "../lib/store";
import type { Conversation, Me, Member, Role } from "../lib/types";
import AISettings from "./AISettings";
import { Avatar, Button, ErrorText, inputClass, Modal } from "./ui";

export function NewChannelModal({ onClose }: { onClose: () => void }) {
  const slug = useStore((s) => s.ws!.slug);
  const isManager = useStore((s) => s.ws!.role === "owner" || s.ws!.role === "admin");
  const nav = useNavigate();
  const [name, setName] = useState("");
  const [topic, setTopic] = useState("");
  const [isPrivate, setPrivate] = useState(false);
  const [restricted, setRestricted] = useState(false);
  const [error, setError] = useState("");

  async function create(e: React.FormEvent) {
    e.preventDefault();
    try {
      const c = await api<Conversation>(`/w/${slug}/conversations/`, { method: "POST", json: {
        name, topic, is_private: isPrivate, posting_restricted: restricted } });
      upsertConversation(c);
      onClose();
      nav(`/w/${slug}/c/${c.id}`);
    } catch (err) { setError((err as Error).message); }
  }

  return (
    <Modal title="Create a channel" onClose={onClose}>
      <form onSubmit={create} className="space-y-4">
        <label className="block text-sm font-medium">Name
          <div className="relative mt-1">
            <Hash size={15} className="absolute top-2.5 left-3 text-faint" />
            <input autoFocus className={`${inputClass} pl-8`} placeholder="e.g. marketing" value={name}
              onChange={(e) => setName(e.target.value.toLowerCase().replace(/\s+/g, "-"))} maxLength={80} />
          </div>
        </label>
        <label className="block text-sm font-medium">Topic <span className="font-normal text-faint">(optional)</span>
          <input className={`${inputClass} mt-1`} value={topic} onChange={(e) => setTopic(e.target.value)} maxLength={250} />
        </label>
        <Toggle checked={isPrivate} onChange={setPrivate} title="Make private" hint="Only invited people can find and read it." />
        {isManager && <Toggle checked={restricted} onChange={setRestricted} title="Announcement channel"
          hint="Only channel admins can post; everyone else reads and reacts." />}
        <ErrorText>{error}</ErrorText>
        <div className="flex justify-end"><Button disabled={!name}>Create</Button></div>
      </form>
    </Modal>
  );
}

function Toggle({ checked, onChange, title, hint }: { checked: boolean; onChange: (v: boolean) => void; title: string; hint: string }) {
  return (
    <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-line p-3">
      <input type="checkbox" className="mt-1" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span><span className="block text-sm font-medium">{title}</span><span className="text-xs text-muted">{hint}</span></span>
    </label>
  );
}

export function BrowseChannelsModal({ onClose }: { onClose: () => void }) {
  const slug = useStore((s) => s.ws!.slug);
  const nav = useNavigate();
  const [list, setList] = useState<{ id: number; name: string; topic: string; member_count: number; is_member: boolean }[]>([]);
  const [q, setQ] = useState("");
  useEffect(() => { api<typeof list>(`/w/${slug}/channels/`).then(setList); }, [slug]);

  async function open(id: number, member: boolean) {
    if (!member) upsertConversation(await api<Conversation>(`/w/${slug}/conversations/${id}/join/`, { method: "POST" }));
    onClose();
    nav(`/w/${slug}/c/${id}`);
  }

  const shown = list.filter((c) => c.name.includes(q.toLowerCase()) || c.topic.toLowerCase().includes(q.toLowerCase()));
  return (
    <Modal title="Browse channels" onClose={onClose}>
      <div className="relative mb-3">
        <Search size={15} className="absolute top-2.5 left-3 text-faint" />
        <input autoFocus className={`${inputClass} pl-8`} placeholder="Search channels" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      <ul className="divide-y divide-line">
        {shown.map((c) => (
          <li key={c.id} className="flex items-center gap-3 py-2.5">
            <div className="min-w-0 flex-1">
              <div className="font-medium">#{c.name}</div>
              <div className="truncate text-xs text-muted">{c.member_count} members{c.topic && ` · ${c.topic}`}</div>
            </div>
            <Button variant={c.is_member ? "quiet" : "primary"} onClick={() => open(c.id, c.is_member)}>
              {c.is_member ? "Open" : "Join"}
            </Button>
          </li>
        ))}
        {shown.length === 0 && <li className="py-6 text-center text-sm text-faint">No channels found.</li>}
      </ul>
    </Modal>
  );
}

export function PersonPicker({ selected, onToggle, exclude }: {
  selected: number[]; onToggle: (id: number) => void; exclude?: number[];
}) {
  const members = useStore((s) => s.members);
  const online = useStore((s) => s.online);
  const [q, setQ] = useState("");
  const shown = members.filter((m) => m.is_active && !exclude?.includes(m.user_id) &&
    (m.name + m.email).toLowerCase().includes(q.toLowerCase()));
  return (
    <div>
      <input autoFocus className={inputClass} placeholder="Search people" value={q} onChange={(e) => setQ(e.target.value)} />
      <ul className="mt-2 max-h-72 overflow-y-auto">
        {shown.map((m) => (
          <li key={m.user_id}>
            <button onClick={() => onToggle(m.user_id)} className="flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left hover:bg-sunk">
              <Avatar name={m.name} id={m.user_id} url={m.avatar_url} size={32} online={online.has(m.user_id)} />
              <div className="min-w-0 flex-1">
                <div className="text-sm font-medium">{m.name}</div>
                <div className="truncate text-xs text-muted">{m.title || m.email}</div>
              </div>
              {selected.includes(m.user_id) && <Check size={16} className="text-teal" />}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function NewDmModal({ onClose }: { onClose: () => void }) {
  const slug = useStore((s) => s.ws!.slug);
  const meId = useStore((s) => s.me!.id);
  const nav = useNavigate();
  const [sel, setSel] = useState<number[]>([]);
  const [error, setError] = useState("");

  async function start() {
    try {
      const c = await api<Conversation>(`/w/${slug}/dms/`, { method: "POST", json: { user_ids: sel } });
      upsertConversation(c);
      onClose();
      nav(`/w/${slug}/c/${c.id}`);
    } catch (e) { setError((e as Error).message); }
  }

  return (
    <Modal title="New message" onClose={onClose}>
      <PersonPicker selected={sel} exclude={[meId]}
        onToggle={(id) => setSel((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id].slice(0, 8)))} />
      <ErrorText>{error}</ErrorText>
      <div className="mt-4 flex justify-end">
        <Button disabled={!sel.length} onClick={start}>{sel.length > 1 ? `Start group (${sel.length + 1})` : "Start chat"}</Button>
      </div>
    </Modal>
  );
}

export function AddPeopleModal({ conversation, onClose }: { conversation: Conversation; onClose: () => void }) {
  const slug = useStore((s) => s.ws!.slug);
  const [current, setCurrent] = useState<number[]>([]);
  const [sel, setSel] = useState<number[]>([]);
  const [error, setError] = useState("");
  useEffect(() => {
    api<{ id: number }[]>(`/w/${slug}/conversations/${conversation.id}/members/`).then((l) => setCurrent(l.map((x) => x.id)));
  }, [slug, conversation.id]);

  async function add() {
    try {
      await api(`/w/${slug}/conversations/${conversation.id}/members/`, { method: "POST", json: { user_ids: sel } });
      onClose();
    } catch (e) { setError((e as Error).message); }
  }

  return (
    <Modal title={`Add people to #${conversation.name}`} onClose={onClose}>
      <PersonPicker selected={sel} exclude={current}
        onToggle={(id) => setSel((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]))} />
      <ErrorText>{error}</ErrorText>
      <div className="mt-4 flex justify-end"><Button disabled={!sel.length} onClick={add}>Add</Button></div>
    </Modal>
  );
}

const ROLE_LABEL: Record<Role, string> = { owner: "Owner", admin: "Admin", member: "Member", guest: "Guest" };

export function PeopleModal({ onClose }: { onClose: () => void }) {
  const ws = useStore((s) => s.ws!);
  const members = useStore((s) => s.members);
  const meId = useStore((s) => s.me!.id);
  const isManager = ws.role === "owner" || ws.role === "admin";
  const [tab, setTab] = useState<"people" | "invite" | "audit" | "settings" | "ai">("people");
  const [emails, setEmails] = useState("");
  const [role, setRole] = useState<Role>("member");
  const [msg, setMsg] = useState("");
  const [error, setError] = useState("");
  const [audit, setAudit] = useState<{ id: number; actor: string; action: string; target: string; created_at: string }[]>([]);
  const [domain, setDomain] = useState(ws.auto_join_domain);
  const [aiEnabled, setAiEnabled] = useState(ws.ai_enabled);

  useEffect(() => { if (tab === "audit") api<typeof audit>(`/w/${ws.slug}/audit/`).then(setAudit); }, [tab, ws.slug]);

  async function invite(e: React.FormEvent) {
    e.preventDefault();
    setError(""); setMsg("");
    const list = emails.split(/[\s,;]+/).filter(Boolean);
    try {
      const r = await api<unknown[]>(`/w/${ws.slug}/invitations/`, { method: "POST", json: { emails: list, role } });
      setMsg(`Sent ${r.length} invitation${r.length === 1 ? "" : "s"}.`);
      setEmails("");
    } catch (err) { setError((err as Error).message); }
  }

  async function update(m: Member, patch: Partial<Member>) {
    setError("");
    try {
      await api(`/w/${ws.slug}/members/${m.user_id}/`, { method: "PATCH", json: patch });
      loadMembers();
    } catch (err) { setError((err as Error).message); }
  }

  async function saveSettings(e: React.FormEvent) {
    e.preventDefault();
    setError(""); setMsg("");
    try {
      const updated = await api<typeof ws>(`/w/${ws.slug}/`, { method: "PATCH", json: { auto_join_domain: domain, ai_enabled: aiEnabled } });
      useStore.setState({ ws: updated });
      loadAiStatus();
      setMsg("Settings saved.");
    } catch (err) { setError((err as Error).message); }
  }

  const sorted = useMemo(() => [...members].sort((a, b) => Number(b.is_active) - Number(a.is_active)), [members]);
  const tabs = isManager ? (["people", "invite", "settings", "ai", "audit"] as const) : (["people"] as const);

  return (
    <Modal title={ws.name} onClose={onClose} wide>
      <div className="mb-4 flex gap-1 border-b border-line">
        {tabs.map((t) => (
          <button key={t} onClick={() => setTab(t)}
            className={`-mb-px border-b-2 px-3 py-2 text-sm capitalize ${tab === t ? "border-teal font-medium text-teal" : "border-transparent text-muted"}`}>
            {t === "audit" ? "Audit log" : t === "ai" ? "AI" : t}
          </button>
        ))}
      </div>
      {tab === "people" && (
        <ul className="divide-y divide-line">
          {sorted.map((m) => (
            <li key={m.user_id} className={`flex items-center gap-3 py-2.5 ${m.is_active ? "" : "opacity-50"}`}>
              <Avatar name={m.name} id={m.user_id} url={m.avatar_url} size={32} />
              <div className="min-w-0 flex-1">
                <div className="text-sm font-medium">{m.name}{m.user_id === meId && " (you)"}</div>
                <div className="truncate text-xs text-muted">{m.email}{m.title && ` · ${m.title}`}</div>
              </div>
              {isManager && m.user_id !== meId && m.role !== "owner" ? (
                <div className="flex items-center gap-2">
                  <select value={m.role} onChange={(e) => update(m, { role: e.target.value as Role })}
                    className="rounded-md border border-line bg-transparent px-2 py-1 text-xs">
                    {(["admin", "member", "guest"] as Role[]).map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
                  </select>
                  <button onClick={() => update(m, { is_active: !m.is_active })} className="text-xs text-danger hover:underline">
                    {m.is_active ? "Remove" : "Restore"}
                  </button>
                </div>
              ) : <span className="text-xs text-muted">{ROLE_LABEL[m.role]}</span>}
            </li>
          ))}
        </ul>
      )}
      {tab === "invite" && (
        <form onSubmit={invite} className="space-y-3">
          <label className="block text-sm font-medium">Email addresses
            <textarea className={`${inputClass} mt-1`} rows={3} placeholder="name@company.com, other@company.com"
              value={emails} onChange={(e) => setEmails(e.target.value)} />
          </label>
          <label className="block text-sm font-medium">Role
            <select className={`${inputClass} mt-1`} value={role} onChange={(e) => setRole(e.target.value as Role)}>
              <option value="member">Member</option><option value="admin">Admin</option>
              <option value="guest">Guest (can't create channels or post in default channels)</option>
            </select>
          </label>
          <p className="text-xs text-muted">They'll get an email. Signing in with that address accepts the invitation.</p>
          <div className="flex justify-end"><Button disabled={!emails.trim()}>Send invitations</Button></div>
        </form>
      )}
      {tab === "settings" && (
        <form onSubmit={saveSettings} className="space-y-3">
          <label className="block text-sm font-medium">Let anyone with this email domain join
            <input className={`${inputClass} mt-1`} placeholder="yourcompany.com" value={domain} onChange={(e) => setDomain(e.target.value)} />
          </label>
          <p className="text-xs text-muted">Leave empty to require an invitation for everyone. Public domains like gmail.com aren't allowed.</p>
          <Toggle checked={aiEnabled} onChange={setAiEnabled} title="AI assistant"
            hint="Catch-up summaries, Ask, reply suggestions and rewrite. When off, no message text is sent to the AI service. Add your own API key under the AI tab." />
          <div className="flex justify-end"><Button>Save</Button></div>
        </form>
      )}
      {tab === "ai" && <AISettings />}
      {tab === "audit" && (
        <ul className="space-y-2 text-sm">
          {audit.map((a) => (
            <li key={a.id} className="flex gap-3">
              <span className="w-36 shrink-0 text-xs text-faint">{new Date(a.created_at).toLocaleString()}</span>
              <span><b>{a.actor ?? "system"}</b> <code className="text-xs">{a.action}</code> {a.target}</span>
            </li>
          ))}
          {audit.length === 0 && <li className="text-faint">No activity yet.</li>}
        </ul>
      )}
      {msg && <p className="mt-3 text-sm text-teal">{msg}</p>}
      <ErrorText>{error}</ErrorText>
    </Modal>
  );
}

export function ProfileModal({ onClose }: { onClose: () => void }) {
  const me = useStore((s) => s.me!);
  const [name, setName] = useState(me.display_name);
  const [status, setStatus] = useState(me.status_text);
  const [error, setError] = useState("");
  const nav = useNavigate();

  async function save(e: React.FormEvent) {
    e.preventDefault();
    try {
      const updated = await api<Me>("/me/", { method: "PATCH", json: { display_name: name, status_text: status } });
      useStore.setState({ me: updated });
      loadMembers();
      onClose();
    } catch (err) { setError((err as Error).message); }
  }

  return (
    <Modal title="Your profile" onClose={onClose}>
      <form onSubmit={save} className="space-y-3">
        <label className="block text-sm font-medium">Display name
          <input className={`${inputClass} mt-1`} value={name} onChange={(e) => setName(e.target.value)} maxLength={80} />
        </label>
        <label className="block text-sm font-medium">Status
          <input className={`${inputClass} mt-1`} placeholder="In meetings until 3pm" value={status} onChange={(e) => setStatus(e.target.value)} maxLength={140} />
        </label>
        <ErrorText>{error}</ErrorText>
        <div className="flex justify-end"><Button>Save</Button></div>
      </form>
      <button onClick={() => { onClose(); nav("/account"); }} className="mt-5 flex w-full items-center justify-between rounded-xl border border-line p-3 text-left hover:border-teal">
        <span><span className="block text-sm font-medium">Devices, passkeys and sign-in alerts</span><span className="block text-xs text-muted">Manage where you're signed in</span></span>
        <ChevronRight size={16} className="text-faint" />
      </button>
    </Modal>
  );
}

