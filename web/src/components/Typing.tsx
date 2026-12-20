import { useEffect, useState } from "react";
import { useStore } from "../lib/store";

export function useTypingNames(conversationId: number, threadId: number | null = null) {
  const typing = useStore((s) => s.typing[conversationId]);
  const [, tick] = useState(0);
  useEffect(() => {
    const t = window.setInterval(() => tick((n) => n + 1), 1000);
    return () => window.clearInterval(t);
  }, []);
  const now = Date.now();
  return Object.values(typing ?? {}).filter((t) => t.until > now && (t.threadId ?? null) === threadId).map((t) => t.name);
}

export function typingText(names: string[]) {
  if (names.length === 0) return "";
  if (names.length === 1) return `${names[0]} is typing…`;
  if (names.length === 2) return `${names[0]} and ${names[1]} are typing…`;
  return "Several people are typing…";
}

export default function Typing({ conversationId, threadId = null }: { conversationId: number; threadId?: number | null }) {
  const text = typingText(useTypingNames(conversationId, threadId));
  return <div className="h-5 px-5 text-[12.5px] text-muted md:px-7" aria-live="polite">{text}</div>;
}
