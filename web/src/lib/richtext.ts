// Message text is never rendered as HTML. It is tokenized here and the
// tokens are turned into React elements, so user input can't inject markup.

export type Token =
  | { t: "text"; v: string }
  | { t: "bold" | "italic" | "strike"; v: string }
  | { t: "code"; v: string }
  | { t: "codeblock"; v: string }
  | { t: "link"; v: string }
  | { t: "mention"; id: number }
  | { t: "everyone"; v: string }
  | { t: "br" };

const INLINE = new RegExp(
  [
    "`([^`\\n]+)`",                              // 1 inline code
    "<@(\\d+)>",                                 // 2 user mention
    "<!(channel|here|everyone)>",                // 3 everyone
    "(https?:\\/\\/[^\\s<>()]+[^\\s<>().,;:!?'\"])", // 4 link
    "\\*\\*([^*\\n]+)\\*\\*",                    // 5 bold
    "(?<![\\w])_([^_\\n]+)_(?![\\w])",           // 6 italic
    "~([^~\\n]+)~",                              // 7 strike
    "(\\n)",                                     // 8 line break
  ].join("|"),
  "g",
);

function inline(text: string, out: Token[]) {
  let last = 0;
  for (const m of text.matchAll(INLINE)) {
    if (m.index! > last) out.push({ t: "text", v: text.slice(last, m.index) });
    if (m[1] !== undefined) out.push({ t: "code", v: m[1] });
    else if (m[2] !== undefined) out.push({ t: "mention", id: Number(m[2]) });
    else if (m[3] !== undefined) out.push({ t: "everyone", v: m[3] });
    else if (m[4] !== undefined) out.push({ t: "link", v: m[4] });
    else if (m[5] !== undefined) out.push({ t: "bold", v: m[5] });
    else if (m[6] !== undefined) out.push({ t: "italic", v: m[6] });
    else if (m[7] !== undefined) out.push({ t: "strike", v: m[7] });
    else out.push({ t: "br" });
    last = m.index! + m[0].length;
  }
  if (last < text.length) out.push({ t: "text", v: text.slice(last) });
}

export function tokenize(body: string): Token[] {
  const out: Token[] = [];
  const parts = body.split(/```(?:[a-z]*\n)?([\s\S]*?)```/g);
  parts.forEach((part, i) => {
    if (i % 2 === 1) out.push({ t: "codeblock", v: part.replace(/\n$/, "") });
    else if (part) inline(part, out);
  });
  return out;
}

/** Composer text uses readable "@Name"; the wire format uses <@id>. */
export function encodeMentions(text: string, picked: Map<string, number>): string {
  let out = text;
  // Longest names first so "@Ann Lee" wins over "@Ann".
  const names = [...picked.keys()].sort((a, b) => b.length - a.length);
  for (const name of names) {
    const esc = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    out = out.replace(new RegExp(`@${esc}(?![\\w])`, "g"), `<@${picked.get(name)}>`);
  }
  return out.replace(/@(channel|here|everyone)\b/g, "<!$1>");
}

export function decodeMentions(body: string, nameOf: (id: number) => string | undefined) {
  const picked = new Map<string, number>();
  const text = body
    .replace(/<@(\d+)>/g, (_, id) => {
      const name = nameOf(Number(id)) ?? `user${id}`;
      picked.set(name, Number(id));
      return `@${name}`;
    })
    .replace(/<!(channel|here|everyone)>/g, "@$1");
  return { text, picked };
}

/** Plain text for previews, notifications and the document title. */
export function plainText(body: string, nameOf: (id: number) => string | undefined) {
  return decodeMentions(body, nameOf).text.replace(/[*_~`]/g, "");
}
