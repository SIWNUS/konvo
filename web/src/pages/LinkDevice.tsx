import { Check, MonitorSmartphone, ShieldAlert } from "lucide-react";
import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { BarActions, SplitFrame } from "../components/Frame";
import { Button } from "../components/ui";
import { timeAgo } from "../components/ui";
import { api } from "../lib/api";
import { useStore } from "../lib/store";
import type { LinkInfo } from "../lib/types";

/** Opened from the QR code on a screen that wants to sign in as you. */
export default function LinkDevice() {
  const { id } = useParams();
  const me = useStore((s) => s.me!);
  const nav = useNavigate();
  const [info, setInfo] = useState<LinkInfo | null>(null);
  const [error, setError] = useState("");
  const [result, setResult] = useState<"approved" | "declined" | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api<LinkInfo>(`/auth/link/${id}/`).then(setInfo).catch((e) => setError((e as Error).message));
  }, [id]);

  async function answer(approve: boolean) {
    setBusy(true);
    try {
      await api(`/auth/link/${id}/`, { method: "POST", json: { approve } });
      setResult(approve ? "approved" : "declined");
    } catch (e) { setError((e as Error).message); }
    setBusy(false);
  }

  return (
    <SplitFrame bar={<BarActions />} aside={
      <p className="font-display text-[30px] leading-tight font-semibold tracking-tight">One tap to sign in somewhere else, without typing a thing.</p>}>
    <div className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center">
      {result ? (
        <div role="status">
          <div className="grid h-11 w-11 place-items-center rounded-full bg-teal-wash text-teal"><Check size={22} /></div>
          <h1 className="mt-4 font-display text-2xl font-semibold">{result === "approved" ? "That screen is signing in" : "Request declined"}</h1>
          <p className="mt-1 text-[15px] text-muted">
            {result === "approved" ? `It will open as ${me.email} in a few seconds. Remove it any time under Account and security.`
              : "Nothing was signed in. If you didn't start this, no one is getting into your account."}
          </p>
          <Button className="mt-6" onClick={() => nav("/", { replace: true })}>Back to chats</Button>
        </div>
      ) : error && !info ? (
        <div role="alert">
          <h1 className="font-display text-2xl font-semibold">Can't use this code</h1>
          <p className="mt-1 text-[15px] text-muted">{error}</p>
          <Link to="/" className="mt-6 inline-block text-sm text-teal">Back to chats</Link>
        </div>
      ) : !info ? (
        <p className="font-mono text-xs text-faint">looking up the request…</p>
      ) : (
        <div>
          <div className="grid h-11 w-11 place-items-center rounded-full bg-teal-wash text-teal"><MonitorSmartphone size={22} /></div>
          <h1 className="mt-4 font-display text-2xl font-semibold">Sign in on another screen?</h1>
          <p className="mt-1 text-[15px] text-muted">
            <b className="font-medium text-ink">{info.label}</b>
            {info.ip && <> · <span className="font-mono text-[13px]">{info.ip}</span></>} asked {timeAgo(info.created_at)} to sign in as <b className="font-medium text-ink">{me.email}</b>.
          </p>
          <div className="mt-5 rounded-xl border border-line bg-surface p-4 text-center">
            <p className="text-sm text-muted">Does that screen show this code?</p>
            <p className="mt-1 font-mono text-[28px] font-medium tracking-[0.18em]">{info.code}</p>
          </div>
          <p className="mt-4 flex gap-2 text-sm text-muted"><ShieldAlert size={16} className="mt-0.5 shrink-0 text-marigold" />
            Only approve if you're looking at that screen right now. If someone sent you this link or code, decline.</p>
          {error && <p className="mt-3 text-sm text-danger" role="alert">{error}</p>}
          <div className="mt-6 flex gap-2">
            <Button className="flex-1 py-2.5" disabled={busy} onClick={() => answer(true)}>Yes, sign it in</Button>
            <Button variant="quiet" className="flex-1 border border-line py-2.5" disabled={busy} onClick={() => answer(false)}>No, decline</Button>
          </div>
        </div>
      )}
    </div>
    </SplitFrame>
  );
}
