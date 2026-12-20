import { ArrowLeft, KeyRound, Laptop, Loader2, Smartphone } from "lucide-react";
import { SplitFrame } from "../components/Frame";
import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Button, ErrorText, inputClass, Switch, timeAgo } from "../components/ui";
import { api } from "../lib/api";
import { addPasskey, passkeysSupported, PasskeyCancelled } from "../lib/auth";
import { signOut, useStore } from "../lib/store";
import type { Me, Passkey, Session, SignInMethod } from "../lib/types";

const METHOD: Record<string, string> = {
  code: "Email code", link: "Email link", passkey: "Passkey", device: "Approved from another device", demo: "Demo sign-in",
};

export default function Security() {
  const me = useStore((s) => s.me!);
  const nav = useNavigate();
  const [sessions, setSessions] = useState<Session[] | null>(null);
  const [passkeys, setPasskeys] = useState<Passkey[] | null>(null);

  const load = () => {
    api<Session[]>("/auth/sessions/").then(setSessions).catch(() => setSessions([]));
    api<Passkey[]>("/auth/passkeys/").then(setPasskeys).catch(() => setPasskeys([]));
  };
  useEffect(load, []);

  const back = () => (window.history.length > 1 ? nav(-1) : nav("/"));
  const jump = (id: string) => document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });
  return (
    <SplitFrame
      bar={<button onClick={back} className="flex items-center gap-1 text-sm text-muted hover:text-ink"><ArrowLeft size={14} />Back</button>}
      aside={
        <div>
          <button onClick={back} className="mb-8 flex items-center gap-1.5 text-sm text-white/70 hover:text-white"><ArrowLeft size={14} />Back to chats</button>
          <p className="font-display text-[30px] leading-tight font-semibold tracking-tight">Account and security</p>
          <nav className="mt-6 space-y-1 text-[15px]" aria-label="On this page">
            {[["devices", "Where you're signed in"], ["passkeys", "Passkeys"], ["approve", "Approve a sign-in"], ["alerts", "Sign-in alerts"]].map(([id, label]) => (
              <button key={id} onClick={() => jump(id)} className="block w-full rounded-lg px-3 py-2 text-left text-white/70 hover:bg-white/10 hover:text-white">{label}</button>
            ))}
          </nav>
        </div>
      }>
      <h1 className="font-display text-[28px] font-semibold tracking-tight">Account and security</h1>
      <p className="mt-1 text-[15px] text-muted">{me.email}</p>
      <div className="mt-2 grid items-start gap-x-8 lg:grid-cols-2">
        <div><Devices sessions={sessions} reload={load} /></div>
        <div><Passkeys passkeys={passkeys} reload={load} /><ApproveSignIn /><Alerts me={me} /></div>
      </div>
    </SplitFrame>
  );
}

function Section({ id, title, hint, children }: { id: string; title: string; hint?: string; children: React.ReactNode }) {
  return (
    <section id={id} className="mt-8 scroll-mt-6">
      <h2 className="font-display text-lg font-semibold">{title}</h2>
      {hint && <p className="mt-0.5 text-sm text-muted">{hint}</p>}
      <div className="mt-3 overflow-hidden rounded-xl border border-line bg-surface">{children}</div>
    </section>
  );
}

function Devices({ sessions, reload }: { sessions: Session[] | null; reload: () => void }) {
  const nav = useNavigate();
  async function end(s: Session) {
    if (s.current) { await signOut(); nav("/login"); return; }
    await api(`/auth/sessions/${s.id}/`, { method: "DELETE" });
    reload();
  }
  async function endOthers() {
    await api("/auth/sessions/", { method: "DELETE" });
    reload();
  }
  return (
    <Section id="devices" title="Where you're signed in" hint="If you don't recognise a device, sign it out. Anyone using it is signed out straight away.">
      {sessions === null ? <Loading /> : (
        <>
          <ul className="divide-y divide-line">
            {sessions.map((s) => (
              <li key={s.id} className="flex items-center gap-3 p-4">
                <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-sunk text-muted">
                  {s.device === "mobile" || /Android|iPhone|iPad/.test(s.label) ? <Smartphone size={18} /> : <Laptop size={18} />}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-x-2 text-sm font-medium">
                    {s.label}
                    {s.current && <span className="rounded bg-teal-wash px-1.5 py-0.5 text-[11px] font-medium text-teal">This device</span>}
                  </p>
                  <p className="text-xs text-muted">
                    {METHOD[s.method as SignInMethod] ?? "Signed in"}{s.ip && <> · <span className="font-mono">{s.ip}</span></>} · {s.current ? "active now" : `active ${timeAgo(s.last_used_at)}`}
                  </p>
                </div>
                <Button variant="quiet" className="shrink-0 !px-2.5 text-danger" onClick={() => end(s)}>Sign out</Button>
              </li>
            ))}
          </ul>
          {sessions.length > 1 && (
            <div className="border-t border-line bg-sunk/50 px-4 py-2.5">
              <button onClick={endOthers} className="text-sm font-medium text-danger">Sign out all other devices</button>
            </div>
          )}
        </>
      )}
    </Section>
  );
}

function Passkeys({ passkeys, reload }: { passkeys: Passkey[] | null; reload: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [added, setAdded] = useState("");
  const supported = passkeysSupported();

  async function add() {
    setBusy(true); setError(""); setAdded("");
    try {
      const p = await addPasskey();
      setAdded(`Added “${p.name}”. Next time, choose “Use a passkey” on the sign-in screen.`);
      reload();
    } catch (e) { if (!(e instanceof PasskeyCancelled)) setError((e as Error).message); }
    setBusy(false);
  }
  async function remove(p: Passkey) {
    await api(`/auth/passkeys/${p.id}/`, { method: "DELETE" });
    setAdded("");
    reload();
  }
  return (
    <Section id="passkeys" title="Passkeys" hint="Sign in with your fingerprint, face or screen lock. Nothing to type, nothing to intercept.">
      {passkeys === null ? <Loading /> : (
        <>
          {passkeys.length > 0 && (
            <ul className="divide-y divide-line">
              {passkeys.map((p) => (
                <li key={p.id} className="flex items-center gap-3 p-4">
                  <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-sunk text-muted"><KeyRound size={18} /></span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">{p.name}{p.synced && <span className="ml-2 text-xs font-normal text-muted">synced across your devices</span>}</p>
                    <p className="text-xs text-muted">Added {timeAgo(p.created_at)} · {p.last_used_at ? `used ${timeAgo(p.last_used_at)}` : "not used yet"}</p>
                  </div>
                  <Button variant="quiet" className="shrink-0 !px-2.5 text-danger" onClick={() => remove(p)}>Remove</Button>
                </li>
              ))}
            </ul>
          )}
          <div className={`p-4 ${passkeys.length ? "border-t border-line" : ""}`}>
            {supported ? (
              <>
                <Button onClick={add} disabled={busy}>{busy ? "Waiting for your device…" : "Add a passkey on this device"}</Button>
                {added && <p className="mt-3 text-sm text-teal" role="status">{added}</p>}
                <ErrorText>{error}</ErrorText>
              </>
            ) : (
              <p className="text-sm text-muted">Passkeys work in the browser version. In the desktop and mobile apps, use an email code or approve from another device.</p>
            )}
          </div>
        </>
      )}
    </Section>
  );
}

function ApproveSignIn() {
  const nav = useNavigate();
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function go(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setError("");
    try {
      const r = await api<{ id: string }>("/auth/link/lookup/", { method: "POST", json: { code } });
      nav(`/link/${r.id}`);
    } catch (err) { setError((err as Error).message); }
    setBusy(false);
  }
  return (
    <Section id="approve" title="Approve a sign-in" hint="Signing in on a computer or tablet? Choose “Sign in with your phone” there, then type the code it shows.">
      <form onSubmit={go} className="p-4">
        <div className="flex gap-2">
          <input aria-label="Code shown on the other screen" className={`${inputClass} font-mono tracking-[0.15em] uppercase`} placeholder="ABCD-EFGH" maxLength={9}
            autoCapitalize="characters" autoCorrect="off" spellCheck={false} value={code} onChange={(e) => { setCode(e.target.value); setError(""); }} />
          <Button disabled={busy || code.replace(/[^a-z0-9]/gi, "").length < 8}>Continue</Button>
        </div>
        <ErrorText>{error}</ErrorText>
        <p className="mt-2 text-xs text-muted">Or point this phone's camera at the QR code on the other screen.</p>
      </form>
    </Section>
  );
}

function Alerts({ me }: { me: Me }) {
  const [on, setOn] = useState(me.login_alerts);
  async function toggle(v: boolean) {
    setOn(v);
    try {
      const updated = await api<Me>("/me/", { method: "PATCH", json: { login_alerts: v } });
      useStore.setState({ me: { ...me, login_alerts: updated.login_alerts } });
    } catch { setOn(!v); }
  }
  return (
    <Section id="alerts" title="Sign-in alerts">
      <div className="flex items-center gap-4 p-4">
        <div className="flex-1">
          <p className="text-sm font-medium">Email me when a new device signs in</p>
          <p className="text-xs text-muted">Sent to {me.email} with the device, address and time, so a stranger can't sit unnoticed.</p>
        </div>
        <Switch checked={on} onChange={toggle} label="Email me when a new device signs in" />
      </div>
    </Section>
  );
}

function Loading() {
  return <div className="grid place-items-center p-6 text-faint"><Loader2 className="animate-spin" size={18} /></div>;
}
