import { afterEach, describe, expect, it, vi } from "vitest";
import type { ChatLine } from "../models";
import { translator } from "../i18n";
import { HISTORY_KEY, chatStarted, firstExchange, groupThreads, loadThreads, shownTitle, syncThread, threadMarkdown, titleFrom, titleLocked } from "./ChatHistoryPanel";
import type { ChatThread } from "../models";

describe("titleFrom", () => {
  it("capitalizes the first letter, including Vietnamese diacritics", () => {
    expect(titleFrom([{ kind: "user", text: "sửa lại biến so_a" }], "New chat")).toBe("Sửa lại biến so_a");
    expect(titleFrom([{ kind: "user", text: "đổi tên file" }], "New chat")).toBe("Đổi tên file");
  });

  it("keeps the rest of the text as typed and still truncates", () => {
    expect(titleFrom([{ kind: "user", text: "fix getUserID bug" }], "New chat")).toBe("Fix getUserID bug");
    const t = titleFrom([{ kind: "user", text: "a".repeat(80) }], "New chat");
    expect(t.length).toBe(48);
    expect(t.endsWith("…")).toBe(true);
  });

  it("a first message of images only: named after the next one with text (T-342)", () => {
    expect(titleFrom([{ kind: "user", text: "", imageCount: 1 }, { kind: "user", text: "what is it" }], "New chat")).toBe("What is it");
  });

  it("falls back when there is no user text", () => {
    expect(titleFrom([], "New chat")).toBe("New chat");
  });

  it("shows a default title in the UI language, keeps real titles", () => {
    const en = translator("en");
    expect(shownTitle("New chat", en)).toBe("New chat");
    expect(shownTitle("Fork · Đoạn chat mới", en)).toBe("Fork · New chat");
    expect(shownTitle("New chat", translator("en"))).toBe("New chat");
    expect(shownTitle("Sửa lại biến so_a", en)).toBe("Sửa lại biến so_a");
  });
});

describe("firstExchange", () => {
  it("returns null before the first reply arrives", () => {
    expect(firstExchange([])).toBeNull();
    expect(firstExchange([{ kind: "user", text: "hi" }])).toBeNull();
  });

  it("takes the reply of the first turn only", () => {
    const lines: ChatLine[] = [
      { kind: "user", text: " sửa so_a thành 70 " },
      { kind: "narrate", verb: "Read" },
      { kind: "token", text: "Đã sửa." },
      { kind: "user", text: "cảm ơn" },
      { kind: "token", text: "Không có gì" },
    ];
    expect(firstExchange(lines)).toEqual({ user: "sửa so_a thành 70", reply: "Đã sửa." });
  });

  it("skips a first turn that failed without any reply", () => {
    const lines: ChatLine[] = [
      { kind: "user", text: "lần 1" },
      { kind: "error", message: "timeout" },
      { kind: "user", text: "lần 2" },
      { kind: "token", text: "ok" },
    ];
    expect(firstExchange(lines)).toEqual({ user: "lần 2", reply: "ok" });
  });
});

describe("titleLocked", () => {
  it("locks AI, user and fork titles", () => {
    expect(titleLocked({})).toBe(false);
    expect(titleLocked({ titleSource: "auto" })).toBe(false);
    expect(titleLocked({ titleSource: "ai" })).toBe(true);
    expect(titleLocked({ titleSource: "user" })).toBe(true);
    expect(titleLocked({ forkedFromId: "x" })).toBe(true);
  });
});

describe("groupThreads", () => {
  const now = Date.now();
  const mk = (id: string, extra: Partial<ChatThread> = {}): ChatThread => ({
    id,
    sessionId: "s",
    workspace: "w",
    title: `chat ${id}`,
    preview: "",
    updatedAt: now,
    lines: [{ kind: "user", text: "hi" }],
    ...extra,
  });

  it("puts pinned first and splits archived out of the day groups", () => {
    const r = groupThreads([mk("a"), mk("b", { pinned: true }), mk("c", { archived: true })], "w", "");
    expect(r.groups.map((g) => g.id)).toEqual(["pinned", "today"]);
    expect(r.groups[0].items.map((t) => t.id)).toEqual(["b"]);
    expect(r.groups[1].items.map((t) => t.id)).toEqual(["a"]);
    expect(r.archived.map((t) => t.id)).toEqual(["c"]);
  });

  it("filters archived chats by search too, and skips empty chats and other workspaces", () => {
    const r = groupThreads(
      [mk("a"), mk("x", { archived: true, title: "needle" }), mk("e", { lines: [] }), mk("o", { workspace: "o" })],
      "w",
      "NEED",
    );
    expect(r.groups).toEqual([]);
    expect(r.archived.map((t) => t.id)).toEqual(["x"]);
  });

  // T-156: rewinding the whole chat empties its lines, but it is still a chat with history.
  it("keeps a chat that was used and then rewound to empty", () => {
    const rewound = mk("r", { lines: [], started: true } as Partial<ChatThread>);
    const r = groupThreads([rewound, mk("n", { lines: [] })], "w", "");
    expect(r.groups.flatMap((g) => g.items.map((t) => t.id))).toEqual(["r"]);
  });
});

describe("syncThread / chatStarted (T-156)", () => {
  const blank: ChatThread = { id: "a", sessionId: "", workspace: "w", title: "New chat", preview: "", updatedAt: 1, lines: [] };

  it("a new chat with no message has not started", () => {
    expect(chatStarted(blank)).toBe(false);
    expect(chatStarted(syncThread(blank, [], "s1"))).toBe(false);
  });

  it("stays started after its lines are rewound away, and keeps its title", () => {
    const used = syncThread(blank, [{ kind: "user", text: "fix the bug" }], "s1");
    expect(chatStarted(used)).toBe(true);
    const rewound = syncThread(used, [], "s1");
    expect(chatStarted(rewound)).toBe(true);
    expect(rewound.title).toBe("Fix the bug");
    expect(rewound.preview).toBe("");
  });

  it("a chat saved by an older build with lines counts as started", () => {
    expect(chatStarted({ ...blank, lines: [{ kind: "user", text: "x" }] })).toBe(true);
  });
});

describe("threadMarkdown", () => {
  it("renders user/assistant sections and merges tokens", () => {
    const md = threadMarkdown({
      title: "T",
      lines: [
        { kind: "user", text: "hello" },
        { kind: "route", text: "r" },
        { kind: "token", text: "Hi there" },
        { kind: "tool", name: "read", output: "x" },
        { kind: "token", text: "done" },
      ],
    });
    expect(md).toBe("# T\n\n## User\n\nhello\n\n## Assistant\n\nHi there\n\n`read`\n\n```\nx\n```\n\ndone\n");
  });

  it("keeps side-by-side reply blocks apart (T-126)", () => {
    const md = threadMarkdown({
      title: "T",
      lines: [
        { kind: "user", text: "go" },
        { kind: "token", text: "Now mul." },
        { kind: "token", text: "Now div." },
      ],
    });
    expect(md).toContain("Now mul.\n\nNow div.");
    expect(firstExchange([{ kind: "user", text: "go" }, { kind: "token", text: "A." }, { kind: "token", text: "B." }])?.reply).toBe("A.\n\nB.");
  });
});

describe("loadThreads", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("drops the `mode_suggest` lines old builds saved (the Rust Engine's mode switch card is gone, T-249)", () => {
    const saved = [
      {
        id: "t1",
        title: "Fix it",
        lines: [
          { kind: "user", text: "fix the bug" },
          { kind: "token", text: "Here is the diff." },
          { kind: "mode_suggest", mode: "agent", reason: "apply it", prompt: "fix the bug" },
          { kind: "worked", ms: 1000, at: 1 },
        ],
      },
    ];
    const store = new Map([[HISTORY_KEY, JSON.stringify(saved)]]);
    vi.stubGlobal("localStorage", { getItem: (k: string) => store.get(k) ?? null });
    const [thread] = loadThreads();
    expect(thread!.lines.map((l) => l.kind)).toEqual(["user", "token", "worked"]);
  });
});
