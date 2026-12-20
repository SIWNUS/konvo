import { describe, expect, it } from "vitest";
import { decodeMentions, encodeMentions, tokenize } from "./richtext";

describe("tokenize", () => {
  it("turns markup into tokens and never passes HTML through", () => {
    const toks = tokenize("**hi** <@5> see https://x.dev/a. <b>no</b>");
    expect(toks).toEqual([
      { t: "bold", v: "hi" },
      { t: "text", v: " " },
      { t: "mention", id: 5 },
      { t: "text", v: " see " },
      { t: "link", v: "https://x.dev/a" },
      { t: "text", v: ". <b>no</b>" },
    ]);
  });

  it("keeps code blocks verbatim", () => {
    expect(tokenize("```js\nconst a = **1**\n```")).toEqual([{ t: "codeblock", v: "const a = **1**" }]);
  });

  it("does not italicise snake_case words", () => {
    expect(tokenize("my_var_name")).toEqual([{ t: "text", v: "my_var_name" }]);
  });

  it("rejects javascript: links", () => {
    expect(tokenize("javascript:alert(1)").some((t) => t.t === "link")).toBe(false);
  });
});

describe("mentions", () => {
  it("round-trips names and ids", () => {
    const picked = new Map([["Ann Lee", 3], ["Ann", 4]]);
    const wire = encodeMentions("hi @Ann Lee and @Ann, @channel", picked);
    expect(wire).toBe("hi <@3> and <@4>, <!channel>");
    const names: Record<number, string> = { 3: "Ann Lee", 4: "Ann" };
    expect(decodeMentions(wire, (id) => names[id]).text).toBe("hi @Ann Lee and @Ann, @channel");
  });
});
