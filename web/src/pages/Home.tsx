import { MessagesSquare, Search, Sparkles } from "lucide-react";
import { Link, Navigate } from "react-router-dom";
import { Kbd } from "../components/ui";
import { useStore } from "../lib/store";

/** Desktop: reopen the most recent chat. Mobile shows the chat list instead (see Shell). */
export default function Home() {
  const ws = useStore((s) => s.ws!);
  const aiOn = useStore((s) => !!s.ai?.available);
  const recent = useStore((s) => Object.values(s.conversations)
    .sort((a, b) => (b.last_message_at ?? "").localeCompare(a.last_message_at ?? ""))[0]);
  if (window.matchMedia("(min-width: 768px)").matches && recent) {
    return <Navigate to={`/w/${ws.slug}/c/${recent.id}`} replace />;
  }
  const tiles = [
    { to: `/w/${ws.slug}/search`, icon: Search, title: "Search messages", text: "Find anything said in the chats you're in." },
    { to: `/w/${ws.slug}/threads`, icon: MessagesSquare, title: "Open threads", text: "Replies you follow, in one list." },
    ...(aiOn ? [{ to: `/w/${ws.slug}/ask`, icon: Sparkles, title: "Ask your chats", text: "Get an answer with the messages it came from." }] : []),
  ];
  return (
    <div className="scroll-thin flex flex-1 flex-col justify-center overflow-y-auto p-6 md:p-10 xl:p-14">
      <p className="font-display text-[32px] leading-tight font-semibold tracking-tight md:text-[44px]">{ws.name}</p>
      <p className="mt-2 max-w-xl text-[15px] text-muted">Pick a chat on the left, or press <Kbd>Ctrl K</Kbd> to jump to one. Nothing here yet? Start a channel or message a teammate.</p>
      <div className="mt-8 grid gap-4 [grid-template-columns:repeat(auto-fit,minmax(min(100%,16rem),1fr))]">
        {tiles.map((t) => (
          <Link key={t.to} to={t.to} className="rounded-2xl border border-line bg-surface p-5 transition-colors hover:border-teal">
            <t.icon size={22} className="text-teal" />
            <p className="mt-6 font-display text-lg font-semibold">{t.title}</p>
            <p className="mt-0.5 text-sm text-muted">{t.text}</p>
          </Link>
        ))}
      </div>
    </div>
  );
}
