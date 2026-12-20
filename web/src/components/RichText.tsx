import { Fragment, useMemo } from "react";
import { tokenize } from "../lib/richtext";
import { nameOf, useStore } from "../lib/store";

export default function RichText({ body }: { body: string }) {
  const meId = useStore((s) => s.me?.id);
  useStore((s) => s.members); // re-render when names load
  const tokens = useMemo(() => tokenize(body), [body]);
  return (
    <>
      {tokens.map((t, i) => {
        switch (t.t) {
          case "text": return <Fragment key={i}>{t.v}</Fragment>;
          case "br": return <br key={i} />;
          case "bold": return <strong key={i} className="font-semibold">{t.v}</strong>;
          case "italic": return <em key={i}>{t.v}</em>;
          case "strike": return <s key={i}>{t.v}</s>;
          case "code":
            return <code key={i} className="rounded bg-sunk px-1 py-px font-mono text-[0.86em]">{t.v}</code>;
          case "codeblock":
            return <pre key={i} className="scroll-thin my-1 overflow-x-auto rounded-lg border border-line bg-sunk p-3 font-mono text-[13px] leading-relaxed">{t.v}</pre>;
          case "link":
            return <a key={i} href={t.v} target="_blank" rel="noopener noreferrer" className="text-teal underline decoration-1 underline-offset-2 break-all">{t.v}</a>;
          case "mention": {
            const mine = t.id === meId;
            return (
              <span key={i} className={`rounded px-0.5 font-medium ${mine ? "bg-marigold-wash text-marigold" : "text-teal"}`}>
                @{nameOf(t.id) ?? "unknown"}
              </span>
            );
          }
          case "everyone":
            return <span key={i} className="rounded bg-marigold-wash px-0.5 font-medium text-marigold">@{t.v}</span>;
        }
      })}
    </>
  );
}
