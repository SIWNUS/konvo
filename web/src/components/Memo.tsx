import { Copy, X } from "lucide-react";
import { Fragment } from "react";
import { useNavigate } from "react-router-dom";
import { useStore } from "../lib/store";
import type { Citation, Memo as MemoT } from "../lib/types";

/**
 * AI output, shown as a memo slip. Citations like [#123] become numbered
 * footnotes that open the original message, so every claim can be checked.
 */
export default function Memo({ memo, onClose, loading }: { memo: MemoT | null; onClose?: () => void; loading?: string }) {
  if (loading) {
    return (
      <div className="memo mx-4 my-3 px-4 pb-4">
        <MemoHead label={loading} />
        <div className="mt-3 space-y-2" aria-busy="true">
          {[92, 78, 64].map((w) => <div key={w} className="h-3 animate-pulse rounded bg-sunk" style={{ width: `${w}%` }} />)}
        </div>
      </div>
    );
  }
  if (!memo) return null;
  const order = memo.citations.map((c) => c.id);
  return (
    <div className="memo mx-4 my-3 px-4 pb-3">
      <MemoHead label={memo.title} meta={memo.meta} onClose={onClose} text={memo.text} />
      <div className="mt-2 space-y-1 text-[14.5px] leading-relaxed">
        {memo.text.split("\n").filter((l) => l.trim()).map((line, i) => {
          const bullet = /^\s*[-•*]\s+/.test(line);
          return (
            <p key={i} className={bullet ? "relative pl-4" : ""}>
              {bullet && <span className="absolute left-0 text-faint">–</span>}
              <CitedLine text={line.replace(/^\s*[-•*]\s+/, "")} order={order} citations={memo.citations} />
            </p>
          );
        })}
      </div>
      {memo.citations.length > 0 && (
        <ol className="mt-3 flex flex-wrap gap-x-3 gap-y-1 border-t border-dashed border-line pt-2 font-mono text-[11px] text-muted">
          {memo.citations.map((c, i) => (
            <li key={c.id}><SourceLink c={c} n={i + 1} long /></li>
          ))}
        </ol>
      )}
    </div>
  );
}

function MemoHead({ label, meta, onClose, text }: { label: string; meta?: string; onClose?: () => void; text?: string }) {
  return (
    <div className="flex items-center gap-2 font-mono text-[11px] tracking-wide text-muted uppercase">
      <span className="text-teal">{label}</span>
      {meta && <span>· {meta}</span>}
      <span className="ml-auto flex items-center gap-1 normal-case">
        {text && (
          <button onClick={() => navigator.clipboard?.writeText(text.replace(/\s*\[#\d+\]/g, ""))}
            className="rounded p-1 hover:bg-sunk" aria-label="Copy summary" title="Copy"><Copy size={13} /></button>
        )}
        {onClose && <button onClick={onClose} className="rounded p-1 hover:bg-sunk" aria-label="Dismiss"><X size={14} /></button>}
      </span>
    </div>
  );
}

function CitedLine({ text, order, citations }: { text: string; order: number[]; citations: Citation[] }) {
  const parts = text.split(/(\[#\d+\])/g);
  return (
    <>
      {parts.map((p, i) => {
        const m = /^\[#(\d+)\]$/.exec(p);
        if (!m) return <Fragment key={i}>{p.replace(/\*\*/g, "")}</Fragment>;
        const c = citations.find((x) => x.id === +m[1]);
        return c ? <SourceLink key={i} c={c} n={order.indexOf(c.id) + 1} /> : null;
      })}
    </>
  );
}

function SourceLink({ c, n, long }: { c: Citation; n: number; long?: boolean }) {
  const slug = useStore((s) => s.ws?.slug);
  const nav = useNavigate();
  const go = () => {
    const root = c.parent_id ? `/t/${c.parent_id}` : "";
    nav(`/w/${slug}/c/${c.conversation_id}${root}#m${c.id}`);
  };
  return (
    <button onClick={go} title={`${c.author ?? "Message"}${c.conversation_name ? ` in #${c.conversation_name}` : ""}`}
      className={long ? "hover:text-teal" : "mx-0.5 rounded bg-teal-wash px-1 align-[1px] font-mono text-[10px] text-teal hover:bg-teal hover:text-white"}>
      {long ? <>[{n}] {c.author ?? "message"}{c.conversation_name ? ` · #${c.conversation_name}` : ""}</> : n}
    </button>
  );
}
