import { useEffect, useRef } from "react";

/** Six boxes that behave like one field: paste a whole code, autofill from SMS or
 *  the password manager, backspace to step back, arrows to move. */
export function CodeInput({ value, onChange, onComplete, disabled, invalid, length = 6 }: {
  value: string; onChange: (v: string) => void; onComplete?: (v: string) => void;
  disabled?: boolean; invalid?: boolean; length?: number;
}) {
  const refs = useRef<(HTMLInputElement | null)[]>([]);
  const digits = Array.from({ length }, (_, i) => value[i] ?? "");

  useEffect(() => { if (!value) refs.current[0]?.focus(); }, [value]);

  function commit(next: string, focusAt: number) {
    const v = next.replace(/\D/g, "").slice(0, length);
    onChange(v);
    refs.current[Math.min(focusAt, length - 1)]?.focus();
    if (v.length === length) onComplete?.(v);
  }

  function setAt(i: number, raw: string) {
    let typed = raw.replace(/\D/g, "");
    if (typed.length === 2 && digits[i]) typed = typed.slice(-1); // typed over a filled box: keep the new digit
    if (!typed) return commit(value.slice(0, i) + value.slice(i + 1), i);
    // One digit replaces this box; several (paste, autofill) fill the boxes from here on.
    commit(value.slice(0, i) + typed + value.slice(i + 1), i + typed.length);
  }

  return (
    <div role="group" aria-label="6-digit code" className="flex gap-2"
      onPaste={(e) => { e.preventDefault(); commit(e.clipboardData.getData("text"), length); }}>
      {digits.map((d, i) => (
        <input key={i} ref={(el) => { refs.current[i] = el; }} value={d} disabled={disabled}
          inputMode="numeric" pattern="[0-9]*" autoComplete={i === 0 ? "one-time-code" : "off"} maxLength={i === 0 ? length : 2}
          aria-label={`Digit ${i + 1} of ${length}`} aria-invalid={invalid || undefined}
          onFocus={(e) => e.target.select()}
          onChange={(e) => setAt(i, e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Backspace" && !d && i > 0) { e.preventDefault(); commit(value.slice(0, i - 1), i - 1); }
            if (e.key === "ArrowLeft" && i > 0) refs.current[i - 1]?.focus();
            if (e.key === "ArrowRight" && i < length - 1) refs.current[i + 1]?.focus();
          }}
          className={`h-14 min-w-0 flex-1 rounded-lg border bg-surface text-center font-mono text-2xl outline-none transition-colors focus:border-teal focus:ring-2 focus:ring-teal/20 disabled:opacity-50 ${invalid ? "border-danger" : d ? "border-ink/30" : "border-line"}`} />
      ))}
    </div>
  );
}
