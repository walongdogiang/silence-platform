import { describe, expect, it } from "vitest";
import type { ChatLine } from "./models";
import {
  attachToPrompt,
  cutParams,
  firstUserFrom,
  markUnsent,
  quoteBlock,
  stripMarkdown,
  summarizedCount,
  summarizeLines,
  userTurnsBefore,
  whyNotCut,
} from "./messageMenu";

describe("stripMarkdown", () => {
  it("drops markup and keeps the words", () => {
    const md = [
      "# Title",
      "",
      "Some **bold**, *italic*, `code` and ~~gone~~ text.",
      "- one",
      "- [x] done",
      "> quoted",
      "[docs](https://x.dev) and ![cat](cat.png)",
    ].join("\n");
    expect(stripMarkdown(md)).toBe(
      ["Title", "", "Some bold, italic, code and gone text.", "• one", "done", "quoted", "docs (https://x.dev) and cat"].join("\n"),
    );
  });

  it("keeps code blocks verbatim without fences", () => {
    expect(stripMarkdown("Run:\n```bash\nnpm run **x**\n```")).toBe("Run:\nnpm run **x**");
  });

  it("turns tables into tab-separated rows", () => {
    expect(stripMarkdown("| a | b |\n| --- | --- |\n| 1 | 2 |")).toBe("a\tb\n1\t2");
  });

  it("leaves snake_case and math alone", () => {
    expect(stripMarkdown("call my_func_name with 2 * 3 * 4")).toBe("call my_func_name with 2 * 3 * 4");
  });

  it("keeps inline code verbatim", () => {
    expect(stripMarkdown("Call `__init__` then `a*b*c` and `[x](y)`")).toBe("Call __init__ then a*b*c and [x](y)");
    expect(stripMarkdown("``a `b` c``")).toBe("a `b` c");
  });

  it("keeps escaped punctuation literal", () => {
    expect(stripMarkdown("2 \\* 3 \\* 4 and \\_x\\_")).toBe("2 * 3 * 4 and _x_");
  });

  it("strips nested quotes and autolinks", () => {
    expect(stripMarkdown("> > deep\nsee <https://x.dev>")).toBe("deep\nsee https://x.dev");
  });

  it("keeps a shorter fence inside a longer one", () => {
    expect(stripMarkdown("````md\n```js\nx\n```\n````\nafter")).toBe("```js\nx\n```\nafter");
  });

  it("drops link titles", () => {
    expect(stripMarkdown('[docs](https://x.dev "Docs")')).toBe("docs (https://x.dev)");
  });
});

describe("attach as context", () => {
  it("quotes every line", () => {
    expect(quoteBlock("a\n\nb")).toBe("> a\n>\n> b");
  });

  it("appends under the draft and leaves a line to type on", () => {
    expect(attachToPrompt("", "hi")).toBe("> hi\n\n");
    expect(attachToPrompt("look at this:  \n", "hi")).toBe("look at this:\n\n> hi\n\n");
    expect(attachToPrompt("draft", "   ")).toBe("draft");
  });
});

const lines: ChatLine[] = [
  { kind: "user", text: "first" },
  { kind: "token", text: "a1" },
  { kind: "user", text: "second" },
  { kind: "token", text: "a2" },
  { kind: "user", text: "third" },
];

describe("history cuts", () => {
  it("counts user turns before a line", () => {
    expect(userTurnsBefore(lines, 0)).toBe(0);
    expect(userTurnsBefore(lines, 2)).toBe(1);
    expect(userTurnsBefore(lines, 99)).toBe(3);
  });

  it("finds the first dropped user message", () => {
    expect(firstUserFrom(lines, 1)).toEqual({ kind: "user", text: "second" });
    expect(firstUserFrom(lines, 5)).toBeUndefined();
  });

  it("builds rewind/fork params", () => {
    expect(cutParams(lines, 2)).toMatchObject({ keep_user_turns: 1, text: "second", pick: 1 });
    // Cutting after the end of a turn (Fork chat on an answer): the next user message is dropped.
    expect(cutParams(lines, 4)).toMatchObject({ keep_user_turns: 2, text: "third", pick: 2 });
    // Nothing after: whole history.
    expect(cutParams(lines, 5)).toEqual({});
  });

  it("names every message on the screen, and says which the core never got (T-405)", () => {
    const lost: ChatLine = { kind: "user", text: "go on", at: 2 };
    const all: ChatLine[] = [
      { kind: "user", text: "from outside" },
      { kind: "summary", text: "S", turns: 3, at: 1 },
      lost,
      { kind: "error", message: "a turn is already running" },
      { kind: "user", text: "", at: 3, imageCount: 1, imageFrom: 4 },
    ];
    // The line was written anew meanwhile, as when its images are stored.
    const marked = markUnsent(all.map((l) => ({ ...l })), lost);
    expect(cutParams(marked, 4)).toEqual({
      keep_user_turns: 5,
      text: "[Image #4]",
      shown: [{ text: "from outside", outside: true }, { turns: 3 }, { text: "go on", unsent: true }, { text: "[Image #4]" }],
      pick: 3,
    });
  });

  it("says in words why nothing was cut", () => {
    const t = (key: string) => key;
    expect(whyNotCut(new Error("message not found in the chat (the chat and the core disagree)"), t)).toBe("app.whichMessage");
    expect(whyNotCut("a turn is running", t)).toBe("a turn is running");
  });
});

describe("summarize (T-103.13)", () => {
  const chat: ChatLine[] = [
    { kind: "user", text: "one" },
    { kind: "token", text: "A1" },
    { kind: "user", text: "two" },
    { kind: "token", text: "A2" },
    { kind: "user", text: "three" },
    { kind: "token", text: "A3" },
  ];

  it("up to here: one summary line in place of the messages before, later messages kept", () => {
    expect(summarizedCount(chat, 4, "upto")).toBe(2);
    const out = summarizeLines(chat, 4, "upto", "S", 2, 1);
    expect(out).toEqual([{ kind: "summary", text: "S", turns: 2, at: 1 }, { kind: "user", text: "three" }, { kind: "token", text: "A3" }]);
    // The summary stands for 2 user turns: cutting at "three" still keeps 2, as the core counts.
    expect(cutParams(out, 1)).toMatchObject({ keep_user_turns: 2, text: "three", pick: 1 });
  });

  it("from here: the picked message and after become one summary line at the end", () => {
    expect(summarizedCount(chat, 2, "from")).toBe(2);
    const out = summarizeLines(chat, 2, "from", "S", 2, 1);
    expect(out).toEqual([{ kind: "user", text: "one" }, { kind: "token", text: "A1" }, { kind: "summary", text: "S", turns: 2, at: 1 }]);
    // The next message is turn 4 for the core.
    expect(userTurnsBefore([...out, { kind: "user", text: "four" }], 3)).toBe(3);
  });

  it("an older summary inside the range counts the messages it stands for", () => {
    const lines: ChatLine[] = [{ kind: "summary", text: "old", turns: 3, at: 1 }, { kind: "user", text: "four" }, { kind: "user", text: "five" }];
    expect(summarizedCount(lines, 2, "upto")).toBe(4);
    expect(cutParams(lines, 2)).toMatchObject({ keep_user_turns: 4, text: "five", pick: 2 });
  });
});
