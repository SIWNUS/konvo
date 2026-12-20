import { ChevronRight, Plus } from "lucide-react";
import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { BarActions, SplitFrame } from "../components/Frame";
import { Button, ErrorText, inputClass } from "../components/ui";
import { api } from "../lib/api";
import { refreshWorkspaces, useStore } from "../lib/store";
import type { Workspace } from "../lib/types";

function greeting() {
  const h = new Date().getHours();
  return h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening";
}

export default function Workspaces() {
  const me = useStore((s) => s.me!);
  const workspaces = useStore((s) => s.workspaces);
  const nav = useNavigate();
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const [joinable, setJoinable] = useState<Workspace[]>([]);

  useEffect(() => { api<Workspace[]>("/workspaces/joinable/").then(setJoinable).catch(() => {}); }, []);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    try {
      const ws = await api<Workspace>("/workspaces/", { method: "POST", json: { name } });
      await refreshWorkspaces();
      nav(`/w/${ws.slug}`);
    } catch (err) { setError((err as Error).message); }
  }

  async function join(slug: string) {
    await api(`/workspaces/${slug}/join/`, { method: "POST" });
    await refreshWorkspaces();
    nav(`/w/${slug}`);
  }

  const first = me.name.split(" ")[0];
  return (
    <SplitFrame bar={<BarActions />} aside={
      <div>
        <p className="font-display text-[34px] leading-tight font-semibold tracking-tight">{greeting()},<br />{first}.</p>
        <p className="mt-3 max-w-xs text-[15px] text-white/60">Each workspace is a company or team with its own people, channels and chats. Nothing is shared between them.</p>
      </div>
    }>
      <div className="flex flex-1 flex-col">
        <h1 className="font-display text-[28px] font-semibold tracking-tight lg:hidden">{greeting()}, {first}</h1>
        <h2 className="mt-1 font-display text-2xl font-semibold tracking-tight lg:mt-0">Your workspaces</h2>
        <p className="mt-1 text-[15px] text-muted">{workspaces.length ? "Pick up where you left off." : "You're not in a workspace yet. Create one for your team, or ask an admin to invite you."}</p>
        <ul className="mt-6 grid flex-1 auto-rows-[minmax(14rem,1fr)] gap-4 [grid-template-columns:repeat(auto-fit,minmax(min(100%,22rem),1fr))]">
          {workspaces.map((w) => (
            <li key={w.id}>
              <Link to={`/w/${w.slug}`} className="group relative flex h-full flex-col justify-between overflow-hidden rounded-2xl border border-line bg-surface p-5 transition-colors hover:border-teal">
                <span aria-hidden className="pointer-events-none absolute -right-4 -bottom-16 font-display text-[min(32rem,60vh)] leading-none font-semibold text-sunk select-none">{w.name[0]}</span>
                <div className="relative grid h-14 w-14 place-items-center rounded-xl bg-teal font-display text-2xl font-semibold text-white dark:text-paper">{w.name[0]}</div>
                <div className="relative">
                  <div className="font-display text-xl font-semibold">{w.name}</div>
                  <div className="mt-0.5 flex items-center text-sm text-muted">
                    <span className="capitalize">{w.role} · {w.plan} plan</span>
                    <span className="ml-auto flex items-center gap-1 font-medium text-teal opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100">Open<ChevronRight size={16} /></span>
                  </div>
                </div>
              </Link>
            </li>
          ))}
          {joinable.map((w) => (
            <li key={w.id} className="flex h-full flex-col justify-between rounded-2xl border border-dashed border-line p-5">
              <div className="grid h-14 w-14 place-items-center rounded-xl bg-sunk font-display text-2xl font-semibold text-muted">{w.name[0]}</div>
              <div className="flex items-end gap-3">
                <div className="min-w-0 flex-1"><div className="truncate font-display text-xl font-semibold">{w.name}</div><div className="text-sm text-muted">Open to anyone at @{w.auto_join_domain}</div></div>
                <Button onClick={() => join(w.slug)}>Join</Button>
              </div>
            </li>
          ))}
          <li>
            <form onSubmit={create} className="flex h-full flex-col justify-center gap-6 rounded-2xl border border-dashed border-line p-5 md:p-8">
              <div>
                <div className="mb-4 grid h-14 w-14 place-items-center rounded-xl bg-sunk text-teal"><Plus size={26} /></div>
                <h3 className="font-display text-2xl font-semibold">Create a workspace</h3>
                <p className="mt-1 max-w-sm text-[15px] text-muted">For your company or team. You'll be its owner, and you can invite people by email or let anyone at your company domain join.</p>
              </div>
              <div className="max-w-md">
                <div className="flex gap-2">
                  <input aria-label="Company name" className={inputClass} placeholder="Company name" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} />
                  <Button disabled={!name.trim()}><Plus size={16} />Create</Button>
                </div>
                <ErrorText>{error}</ErrorText>
              </div>
            </form>
          </li>
        </ul>
      </div>
    </SplitFrame>
  );
}
