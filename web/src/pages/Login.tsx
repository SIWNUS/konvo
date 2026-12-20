import { ArrowLeft, CheckCheck, ExternalLink, KeyRound, Loader2, Smartphone, X } from "lucide-react";
import logo from "../assets/logo.svg";
import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { CodeInput } from "../components/CodeInput";
import { PhoneLogin } from "../components/PhoneLogin";
import { Avatar, Button, ErrorText, inputClass } from "../components/ui";
import { api } from "../lib/api";
import { mailProvider, passkeysSupported, passkeySignIn, PasskeyCancelled, recent, safeNext, suggestEmail } from "../lib/auth";
import { deviceLabel, PRODUCT_NAME } from "../lib/config";
import { TOKEN_KEY, tokenStore } from "../lib/storage";
import { loadSession } from "../lib/store";
import type { Me } from "../lib/types";

type PublicConfig = { product_name: string; demo: boolean; demo_users?: { email: string; display_name: string }[] };
type Step = "start" | "code" | "phone" | "link";
const RESEND_SECONDS = 30;
const spentLinks = new Set<string>(); // an email link works once; don't spend it twice if React re-runs the effect

export default function Login() {
  const nav = useNavigate();
  const [params] = useSearchParams();
  const next = safeNext(params.get("next"));
  const [step, setStep] = useState<Step>(params.get("link") ? "link" : "start");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [typo, setTypo] = useState<string | null>(null);
  const [cooldown, setCooldown] = useState(0);
  const [cfg, setCfg] = useState<PublicConfig | null>(null);
  const [remembered, setRemembered] = useState(recent.list());
  const canPasskey = passkeysSupported();
  const finishing = useRef(false);

  useEffect(() => { api<PublicConfig>("/config/").then(setCfg).catch(() => {}); }, []);
  useEffect(() => {
    if (cooldown <= 0) return;
    const t = setTimeout(() => setCooldown(cooldown - 1), 1000);
    return () => clearTimeout(t);
  }, [cooldown]);

  const finish = useCallback(async (token: string, user?: Pick<Me, "email" | "name" | "id">) => {
    if (finishing.current) return;
    finishing.current = true;
    tokenStore.set(token);
    try {
      const { me, workspaces } = await loadSession();
      recent.remember(user ?? me);
      nav(next ?? (workspaces.length === 1 ? `/w/${workspaces[0].slug}` : "/"), { replace: true });
    } catch (err) {
      tokenStore.clear(); finishing.current = false;
      setStep("start"); setError((err as Error).message); setBusy(false);
    }
  }, [nav, next]);

  // Tapped the email link in another tab? That tab stores the session; pick it up here.
  useEffect(() => {
    const onStorage = (e: StorageEvent) => { if (e.key === TOKEN_KEY && e.newValue) finish(e.newValue); };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [finish]);

  // Arrived from the email link: trade it for a session, and take the token out of the address bar first.
  useEffect(() => {
    const token = params.get("link");
    if (!token || spentLinks.has(token)) return;
    spentLinks.add(token);
    window.history.replaceState(null, "", window.location.pathname + (next ? `?next=${encodeURIComponent(next)}` : ""));
    api<{ token: string; user: Me }>("/auth/verify-link/", { method: "POST", json: { token, device: deviceLabel() } })
      .then((r) => finish(r.token, r.user))
      .catch((err) => { setStep("start"); setError((err as Error).message); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function requestCode(to = email, e?: React.FormEvent) {
    e?.preventDefault();
    const fix = suggestEmail(to);
    if (fix && typo !== to) { setTypo(to); return; } // first time: ask "did you mean…?"; sending again goes ahead
    setBusy(true); setError(""); setNote("");
    try {
      await api("/auth/request-code/", { method: "POST", json: { email: to } });
      setEmail(to); setCode(""); setTypo(null); setCooldown(RESEND_SECONDS); setStep("code");
    } catch (err) { setError((err as Error).message); }
    setBusy(false);
  }

  async function verify(withEmail = email, withCode = code) {
    setBusy(true); setError("");
    try {
      const r = await api<{ token: string; user: Me }>("/auth/verify-code/", { method: "POST",
        json: { email: withEmail, code: withCode, device: deviceLabel() } });
      await finish(r.token, r.user);
    } catch (err) { setError((err as Error).message); setCode(""); }
    setBusy(false);
  }

  async function usePasskey() {
    setBusy(true); setError(""); setNote("");
    try {
      const r = await passkeySignIn(deviceLabel());
      await finish(r.token, r.user);
    } catch (err) {
      if (err instanceof PasskeyCancelled) setNote("Passkey sign-in was cancelled. You can try again or use an email code.");
      else setError((err as Error).message);
    }
    setBusy(false);
  }

  const onPhoneSignedIn = useCallback((token: string, user: Me) => { finish(token, user); }, [finish]);
  const name = cfg?.product_name ?? PRODUCT_NAME;
  const inbox = mailProvider(email);

  return (
    <div className="grid min-h-full md:grid-cols-[1.05fr_1fr]">
      <aside className="relative hidden flex-col justify-between overflow-hidden bg-rail p-10 text-white md:flex">
        <div className="flex items-center gap-2.5">
          <img src={logo} alt="" className="h-8 w-8" />
          <span className="font-display text-xl font-semibold">{name}</span>
        </div>
        <Preview />
        <p className="max-w-sm text-[15px] text-white/60">
          Quick replies like your phone, channels and threads like your office, and a summary waiting when you've been away.
        </p>
      </aside>

      <main className="flex items-center justify-center p-6">
        <div className="w-full max-w-[22rem]">
          <div className="mb-10 flex items-center gap-2 md:hidden">
            <img src={logo} alt="" className="h-8 w-8" />
            <span className="font-display text-xl font-semibold">{name}</span>
          </div>

          {step === "link" && (
            <div role="status" className="py-10 text-center">
              <Loader2 className="mx-auto animate-spin text-teal" size={26} />
              <h1 className="mt-4 font-display text-[24px] font-semibold tracking-tight">Signing you in…</h1>
              <p className="mt-1 text-[15px] text-muted">Checking your email link.</p>
            </div>
          )}

          {step === "phone" && <PhoneLogin onSignedIn={onPhoneSignedIn} onBack={() => setStep("start")} />}

          {step === "start" && (
            <div>
              <h1 className="font-display text-[28px] font-semibold tracking-tight">Sign in</h1>
              <p className="mt-1 text-[15px] text-muted">No password. We email you a 6-digit code and a one-tap link.</p>

              {remembered.length > 0 && (
                <section className="mt-6" aria-label="Recent accounts">
                  <div className="flex items-baseline justify-between">
                    <h2 className="text-sm font-medium">On this device</h2>
                    <button className="text-xs text-muted hover:text-ink" onClick={() => { remembered.forEach((r) => recent.forget(r.email)); setRemembered([]); }}>Clear</button>
                  </div>
                  <ul className="mt-2 space-y-1.5">
                    {remembered.map((r) => (
                      <li key={r.email} className="flex items-center rounded-xl border border-line bg-surface hover:border-teal">
                        <button disabled={busy} onClick={() => requestCode(r.email)} className="flex min-w-0 flex-1 items-center gap-3 p-2.5 text-left">
                          <Avatar name={r.name} id={r.id} size={34} round />
                          <span className="min-w-0"><span className="block truncate text-sm font-medium">{r.name}</span><span className="block truncate text-xs text-muted">{r.email}</span></span>
                        </button>
                        <button aria-label={`Forget ${r.email}`} className="mr-1.5 rounded-md p-1.5 text-faint hover:bg-sunk hover:text-ink"
                          onClick={() => { recent.forget(r.email); setRemembered(recent.list()); }}><X size={14} /></button>
                      </li>
                    ))}
                  </ul>
                </section>
              )}

              <form onSubmit={(e) => requestCode(email, e)} className="mt-6">
                <label className="block text-sm font-medium" htmlFor="email">{remembered.length ? "Or use another email" : "Work email"}</label>
                <input id="email" type="email" required autoFocus={!remembered.length} autoComplete="email" className={`${inputClass} mt-1.5`}
                  placeholder="you@company.com" value={email} onChange={(e) => { setEmail(e.target.value); setTypo(null); }} />
                {typo && suggestEmail(typo) && (
                  <p className="mt-2 text-sm" role="status">
                    Did you mean{" "}
                    <button type="button" className="font-medium text-teal underline underline-offset-2"
                      onClick={() => { const fix = suggestEmail(typo)!; setEmail(fix); setTypo(null); requestCode(fix); }}>{suggestEmail(typo)}</button>?
                    <span className="text-muted"> Press Send code again to use what you typed.</span>
                  </p>
                )}
                <ErrorText>{error}</ErrorText>
                <Button className="mt-4 w-full py-2.5" disabled={busy || !email}>{busy ? "Sending…" : "Send code"}</Button>
              </form>

              <div className="my-5 flex items-center gap-3 text-xs text-faint"><span className="h-px flex-1 bg-line" />or<span className="h-px flex-1 bg-line" /></div>
              <div className="space-y-2">
                {canPasskey && (
                  <button disabled={busy} onClick={usePasskey} className="flex w-full items-center gap-3 rounded-lg border border-line bg-surface px-3.5 py-2.5 text-left text-sm font-medium hover:border-teal disabled:opacity-50">
                    <KeyRound size={18} className="text-teal" />
                    <span className="flex-1">Use a passkey<span className="block text-xs font-normal text-muted">Fingerprint, face or screen lock</span></span>
                  </button>
                )}
                <button disabled={busy} onClick={() => { setError(""); setStep("phone"); }} className="flex w-full items-center gap-3 rounded-lg border border-line bg-surface px-3.5 py-2.5 text-left text-sm font-medium hover:border-teal disabled:opacity-50 max-md:hidden">
                  <Smartphone size={18} className="text-teal" />
                  <span className="flex-1">Sign in with your phone<span className="block text-xs font-normal text-muted">Scan a code, approve on your phone</span></span>
                </button>
              </div>
              {note && <p className="mt-3 text-sm text-muted" role="status">{note}</p>}
            </div>
          )}

          {step === "code" && (
            <form onSubmit={(e) => { e.preventDefault(); if (code.length === 6) verify(); }}>
              <button type="button" onClick={() => { setStep("start"); setCode(""); setError(""); }}
                className="mb-4 flex items-center gap-1 text-sm text-muted hover:text-ink"><ArrowLeft size={14} />Use a different email</button>
              <h1 className="font-display text-[28px] font-semibold tracking-tight">Check your inbox</h1>
              <p className="mt-1 text-[15px] text-muted">If <b className="font-medium text-ink">{email}</b> can sign in, a code is on its way. It expires in 10 minutes.</p>
              <div className="mt-6">
                <label className="mb-1.5 block text-sm font-medium" id="code-label">6-digit code</label>
                <CodeInput value={code} onChange={(v) => { setCode(v); setError(""); }} onComplete={(v) => verify(email, v)} disabled={busy} invalid={!!error} />
              </div>
              <ErrorText>{error}</ErrorText>
              <Button className="mt-4 w-full py-2.5" disabled={busy || code.length !== 6}>{busy ? "Signing in…" : "Sign in"}</Button>
              {inbox && (
                <a href={inbox.url} target="_blank" rel="noopener noreferrer" className="mt-2 flex w-full items-center justify-center gap-1.5 rounded-lg border border-line py-2.5 text-sm font-medium hover:border-teal">
                  Open {inbox.name}<ExternalLink size={14} className="text-muted" />
                </a>
              )}
              <p className="mt-4 text-[13px] text-muted">Prefer the link in the email? Tap it and you'll be signed in here too.</p>
              <button type="button" disabled={cooldown > 0 || busy} onClick={() => requestCode(email)} className="mt-2 text-sm text-teal disabled:text-faint">
                {cooldown > 0 ? `Send a new code in ${cooldown}s` : "Send a new code"}
              </button>
            </form>
          )}

          {step === "start" && cfg?.demo && !!cfg.demo_users?.length && (
            <div className="mt-10 border-t border-line pt-5">
              <p className="text-sm font-medium">Try the demo workspace</p>
              <p className="text-[13px] text-muted">Sign in as someone at Northwind Labs. Open a second browser as someone else to see messages arrive live.</p>
              <div className="mt-3 grid grid-cols-2 gap-1.5">
                {cfg.demo_users.map((u, i) => (
                  <button key={u.email} disabled={busy} onClick={() => { setEmail(u.email); verify(u.email, "000000"); }}
                    className="flex items-center gap-2 rounded-lg border border-line bg-surface px-2.5 py-2 text-left text-sm hover:border-teal">
                    <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full font-display text-[11px] font-semibold text-white"
                      style={{ background: ["#2f6f68", "#7a5c2e", "#4f6a8f", "#8a4b4b", "#5b6e3a", "#6b5487"][i % 6] }}>
                      {u.display_name.split(" ").map((p) => p[0]).join("")}
                    </span>
                    <span className="truncate">{u.display_name}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </main>
    </div>
  );
}

/** A still from a real conversation: a quick DM, and the memo someone gets when they come back. */
function Preview() {
  return (
    <div className="mx-auto w-full max-w-md space-y-2 text-[14.5px]" aria-hidden>
      <div className="flex"><p className="max-w-[80%] rounded-2xl rounded-tl-md bg-white/10 px-3.5 py-2">Is the Acme invoice going out today?</p></div>
      <div className="flex justify-end">
        <p className="max-w-[80%] rounded-2xl rounded-tr-md bg-[#1d5a53] px-3.5 py-2">
          Yes, after Sara confirms the PO number
          <span className="ml-2 inline-flex items-center gap-1 font-mono text-[10.5px] text-white/60">4:12 PM <CheckCheck size={13} className="text-[#7fd4c7]" /></span>
        </p>
      </div>
      <div className="memo !mt-6 px-4 pb-3 text-[#14211f]" style={{ ["--surface" as string]: "#f3f6f4", ["--line" as string]: "#cfd9d4" }}>
        <div className="font-mono text-[11px] tracking-wide text-[#0b5f59] uppercase">Catch-up · 38 unread · #finance</div>
        <p className="relative mt-2 pl-4"><span className="absolute left-0 text-[#8d9b97]">–</span>Acme invoice ships today once the PO is confirmed <Cite n={1} /></p>
        <p className="relative pl-4"><span className="absolute left-0 text-[#8d9b97]">–</span>You need to approve the March vendor payments <Cite n={2} /></p>
        <p className="relative pl-4"><span className="absolute left-0 text-[#8d9b97]">–</span>Open question: move payroll cut-off to the 25th? <Cite n={3} /></p>
      </div>
    </div>
  );
}

function Cite({ n }: { n: number }) {
  return <span className="mx-0.5 rounded bg-[#dff0eb] px-1 align-[1px] font-mono text-[10px] text-[#0b5f59]">{n}</span>;
}
