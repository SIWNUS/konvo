import { LogOut, ShieldCheck } from "lucide-react";
import logo from "../assets/logo.svg";
import { Link, useNavigate } from "react-router-dom";
import { PRODUCT_NAME } from "../lib/config";
import { signOut, useStore } from "../lib/store";
import { Avatar } from "./ui";

/** Standalone pages (workspaces, account, sign-in approval) share the login screen's shape:
 *  a dark brand column on wide screens and the content filling everything else. */
export function SplitFrame({ aside, children, bar }: { aside?: React.ReactNode; children: React.ReactNode; bar?: React.ReactNode }) {
  const me = useStore((s) => s.me);
  return (
    <div className="grid h-full lg:grid-cols-[320px_1fr] xl:grid-cols-[380px_1fr]">
      <aside className="hidden flex-col justify-between overflow-y-auto bg-rail p-8 text-white lg:flex">
        <Brand />
        <div className="my-8">{aside}</div>
        {me ? <AsideUser /> : <span />}
      </aside>
      <main className="scroll-thin flex min-w-0 flex-col overflow-y-auto">
        <div className="flex items-center justify-between gap-3 border-b border-line px-4 py-3 lg:hidden">
          <Brand compact />
          {bar}
        </div>
        <div className="flex flex-1 flex-col p-5 md:p-8 xl:p-12">{children}</div>
      </main>
    </div>
  );
}

export function Brand({ compact }: { compact?: boolean }) {
  return (
    <div className="flex items-center gap-2.5">
      <img src={logo} alt="" className="h-8 w-8" />
      <span className={`font-display text-xl font-semibold ${compact ? "text-ink" : ""}`}>{PRODUCT_NAME}</span>
    </div>
  );
}

function AsideUser() {
  const me = useStore((s) => s.me!);
  const nav = useNavigate();
  return (
    <div className="border-t border-white/10 pt-5">
      <div className="flex items-center gap-3">
        <Avatar name={me.name} id={me.id} url={me.avatar_url} size={40} round />
        <div className="min-w-0"><div className="truncate font-medium">{me.name}</div><div className="truncate text-[13px] text-white/60">{me.email}</div></div>
      </div>
      <div className="mt-4 flex gap-5 text-sm text-white/70">
        <Link to="/account" className="flex items-center gap-1.5 hover:text-white"><ShieldCheck size={15} />Security</Link>
        <button onClick={() => signOut().then(() => nav("/login"))} className="flex items-center gap-1.5 hover:text-white"><LogOut size={15} />Sign out</button>
      </div>
    </div>
  );
}

/** Actions for the compact top bar on small screens. */
export function BarActions() {
  const nav = useNavigate();
  return (
    <div className="flex items-center gap-4 text-sm text-muted">
      <Link to="/account" className="flex items-center gap-1 hover:text-ink"><ShieldCheck size={14} />Security</Link>
      <button onClick={() => signOut().then(() => nav("/login"))} className="flex items-center gap-1 hover:text-ink"><LogOut size={14} />Sign out</button>
    </div>
  );
}
