import { ArrowLeft, Loader2 } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../lib/api";
import { deviceLabel } from "../lib/config";
import type { Me } from "../lib/types";
import { Button } from "./ui";
import { QrCode } from "./QrCode";

type Started = { id: string; secret: string; code: string; expires_in: number; approve_url: string };
type Poll = { status: "pending" | "approved" | "denied" | "expired"; token?: string; user?: Me };

/** The WhatsApp Web way in: show a QR code, approve it on a phone that's already signed in. */
export function PhoneLogin({ onSignedIn, onBack }: { onSignedIn: (token: string, user: Me) => void; onBack: () => void }) {
  const [link, setLink] = useState<Started | null>(null);
  const [left, setLeft] = useState(0);
  const [state, setState] = useState<"loading" | "waiting" | "denied" | "error" | "signing">("loading");
  const alive = useRef(true);
  const deadline = useRef(0);
  const latest = useRef(0); // only the newest request may change the screen, so two fast calls can't leave a QR code nobody is polling

  const start = useCallback(async () => {
    const mine = ++latest.current;
    setState("loading");
    try {
      const l = await api<Started>("/auth/link/start/", { method: "POST", json: { device: deviceLabel() } });
      if (!alive.current || mine !== latest.current) return;
      deadline.current = Date.now() + l.expires_in * 1000;
      setLink(l); setLeft(l.expires_in); setState("waiting");
    } catch { if (alive.current && mine === latest.current) setState("error"); }
  }, []);

  useEffect(() => { alive.current = true; start(); return () => { alive.current = false; }; }, [start]);

  // Ask every two seconds whether the phone said yes; fetch a fresh code when this one runs out.
  useEffect(() => {
    if (!link || state !== "waiting") return;
    const tick = setInterval(async () => {
      const secs = Math.max(0, Math.round((deadline.current - Date.now()) / 1000));
      setLeft(secs);
      try {
        const r = await api<Poll>("/auth/link/poll/", { method: "POST", json: { id: link.id, secret: link.secret } });
        if (!alive.current) return;
        if (r.status === "approved" && r.token && r.user) { setState("signing"); onSignedIn(r.token, r.user); }
        else if (r.status === "denied") setState("denied");
        else if (r.status === "expired" || secs === 0) start();
      } catch { /* a missed poll is fine; the next one will do */ }
    }, 2000);
    return () => clearInterval(tick);
  }, [link, state, start, onSignedIn]);

  return (
    <div>
      <button type="button" onClick={onBack} className="mb-4 flex items-center gap-1 text-sm text-muted hover:text-ink"><ArrowLeft size={14} />Other ways to sign in</button>
      <h1 className="font-display text-[28px] font-semibold tracking-tight">Sign in with your phone</h1>
      <p className="mt-1 text-[15px] text-muted">Already signed in on your phone? Approve this screen there. No email, no typing.</p>

      <div className="mt-5 rounded-2xl border border-line bg-white p-4 text-[#0e2f2c]">
        <div className="mx-auto w-full max-w-[13rem]">
          {link && state !== "denied" && state !== "error" ? (
            <div className={state === "signing" ? "opacity-30" : ""}><QrCode value={link.approve_url} label="QR code to sign in" /></div>
          ) : (
            <div className="grid aspect-square place-items-center text-center text-sm text-muted">
              {state === "denied" ? "Declined on your phone." : state === "error" ? "Couldn't reach the server." : <Loader2 className="animate-spin" size={22} />}
            </div>
          )}
        </div>
        {link && state === "waiting" && (
          <div className="mt-3 text-center">
            <div className="font-mono text-[22px] font-medium tracking-[0.18em]" aria-label={`Code ${link.code.split("").join(" ")}`}>{link.code}</div>
            <div className="mt-0.5 font-mono text-[11px] text-[#6b7a76]">new code in {Math.floor(left / 60)}:{String(left % 60).padStart(2, "0")}</div>
          </div>
        )}
        {state === "signing" && <p className="mt-3 text-center text-sm font-medium text-teal">Approved. Signing you in…</p>}
      </div>
      {(state === "denied" || state === "error") && <Button className="mt-3 w-full py-2.5" onClick={start}>Show a new code</Button>}

      <ol className="mt-5 space-y-2 text-sm text-muted">
        <li><b className="font-medium text-ink">On your phone,</b> point the camera at the code. It opens {" "}this app and asks you to approve.</li>
        <li><b className="font-medium text-ink">No camera?</b> Open Account and security, choose “Approve a sign-in”, and type the code above.</li>
      </ol>
    </div>
  );
}
