import { describe, expect, it } from "vitest";
import type { ChatDot, DotState } from "./attention";
import { ago, chatGroups, chatKey, findChats, foldsOver, holdStatus, loadList, projectNames, projectOrder, type ListInput } from "./chatList";
import type { ChatThread } from "./models";

const A = "D:/work/shop";
const B = "D:/work/site";
const mk = (id: string, over: Partial<ChatThread> = {}): ChatThread => ({ id, sessionId: `s-${id}`, workspace: A, title: id, preview: "", updatedAt: 0, lines: [{ kind: "user", text: "hi" }], ...over });
const dot = (state: DotState): ChatDot => ({ state, label: "history.running" });
const input = (threads: ChatThread[], over: Partial<ListInput> = {}): ListInput => ({
  threads,
  by: "project",
  archived: false,
  dots: {},
  activeId: "",
  workspace: A,
  order: projectOrder([], threads, A),
  folded: new Set(),
  long: new Set(),
  ...over,
});
/** Each group as "name: ids", a fork as "-id". */
const drawn = (o: ListInput) => chatGroups(o).map((g) => `${g.name || g.status}: ${g.rows.map((r) => (r.child ? "-" : "") + r.thread.id).join(" ")}`.trim());

describe("projects", () => {
  it("one group per folder however it is written, the first one first; the open folder also without a chat", () => {
    const t = [mk("a"), mk("b", { workspace: B, updatedAt: 9 }), mk("c", { workspace: "d:\\work\\SHOP\\", updatedAt: 1 })];
    expect(drawn(input(t))).toEqual(["shop: c a", "site: b"]);
    expect(drawn(input([mk("b", { workspace: B })]))).toEqual(["shop:", "site: b"]);
  });

  it("the order stays as it was, whatever the chats do; a new project comes before the old ones", () => {
    const at = (workspace: string, updatedAt: number) => ({ workspace, updatedAt });
    const first = projectOrder([], [at(A, 1), at(B, 5), at("D:/x", 3)], A);
    expect(first).toEqual(["d:/work/shop", "d:/work/site", "d:/x"]);
    expect(projectOrder(first, [at(A, 1), at(B, 5), at("D:/x", 99)], A)).toEqual(first);
    expect(projectOrder(first, [at(A, 1), at(B, 5), at("D:/x", 3), at("D:/new", 2)], A)).toEqual(["d:/work/shop", "d:/new", "d:/work/site", "d:/x"]);
    expect(projectOrder(first, [at(A, 1), at(B, 5), at("D:/x", 3)], B)).toEqual(["d:/work/site", "d:/work/shop", "d:/x"]);
  });

  it("two projects of one name show their parent folder too", () => {
    expect([...projectNames(["D:/one/app", "D:/two/app", "d:/ONE/app/", B]).values()]).toEqual(["app (ONE)", "app (two)", "site"]);
  });

  it("pinned first, then the newest; chats without a message stay out, one rewound to empty does not (T-156)", () => {
    const t = [mk("old", { updatedAt: 1 }), mk("new", { updatedAt: 2 }), mk("pin", { pinned: true }), mk("blank", { lines: [] }), mk("rewound", { lines: [], started: true })];
    expect(drawn(input(t))).toEqual(["shop: pin new old rewound"]);
  });

  it("archived chats only when they are asked for", () => {
    const t = [mk("a"), mk("z", { archived: true, workspace: B })];
    expect(drawn(input(t))).toEqual(["shop: a"]);
    expect(drawn(input(t, { archived: true }))).toEqual(["site: z"]);
  });
});

describe("forks", () => {
  it("stand under their chat, also a fork of a fork; the newest message of the family places it", () => {
    const t = [mk("a", { updatedAt: 1 }), mk("b", { updatedAt: 5 }), mk("a1", { forkedFromId: "a", updatedAt: 2 }), mk("a2", { forkedFromId: "a1", updatedAt: 9 })];
    expect(drawn(input(t))).toEqual(["shop: a -a2 -a1 b"]);
  });

  it("stand on their own when their chat is deleted, archived or in another project, or when they are pinned", () => {
    const f = { forkedFromId: "a" };
    expect(drawn(input([mk("f", f)]))).toEqual(["shop: f"]);
    expect(drawn(input([mk("a", { archived: true }), mk("f", f)]))).toEqual(["shop: f"]);
    expect(drawn(input([mk("a", { workspace: B }), mk("f", f)]))).toEqual(["shop: f", "site: a"]);
    expect(drawn(input([mk("a", { updatedAt: 9 }), mk("f", { ...f, pinned: true })]))).toEqual(["shop: f a"]);
  });

  it("an archived chat in between does not cut the line; chats that name each other do not hang", () => {
    const t = [mk("a"), mk("m", { forkedFromId: "a", archived: true }), mk("f", { forkedFromId: "m" })];
    expect(drawn(input(t))).toEqual(["shop: a -f"]);
    expect(chatGroups(input([mk("x", { forkedFromId: "x" }), mk("y", { forkedFromId: "gone" })]))[0]!.rows).toHaveLength(2);
  });

  it("folded: the chat, and a folded project, have the most urgent dot inside", () => {
    const t = [mk("a"), mk("f", { forkedFromId: "a" }), mk("g", { forkedFromId: "a" })];
    const dots = { a: dot("done"), f: dot("running"), g: dot("waiting") };
    const [g] = chatGroups(input(t, { dots, folded: new Set([chatKey("a")]) }));
    expect(g!.rows).toMatchObject([{ kids: 2, folded: true, dot: { state: "waiting" } }]);
    expect(g!.dot).toBeUndefined();
    const [p] = chatGroups(input(t, { dots, folded: new Set(["p:d:/work/shop"]) }));
    expect(p).toMatchObject({ rows: [], folded: true, more: 0, dot: { state: "waiting" } });
    expect(chatGroups(input(t, { dots }))[0]!.rows[0]!.dot!.state).toBe("done");
  });
});

describe("Show n more", () => {
  const many = (n: number, over: Partial<ChatThread> = {}) => Array.from({ length: n }, (_, i) => mk(`${over.workspace ? "b" : "a"}${i}`, { updatedAt: 100 - i, ...over }));

  it("10 chats of the first project, 4 of the others; all of them once asked for", () => {
    const t = [...many(12), ...many(7, { workspace: B })];
    expect(chatGroups(input(t)).map((g) => [g.rows.length, g.more, g.long])).toEqual([[10, 2, false], [4, 3, false]]);
    expect(chatGroups(input(t, { long: new Set(["p:d:/work/site"]) })).map((g) => [g.rows.length, g.more, g.long])).toEqual([[10, 2, false], [7, 0, true]]);
  });

  it("never hides a chat with a dot (its own or a fork's), the open one or a pinned one", () => {
    const t = [...many(12), mk("dot"), mk("open"), mk("pin", { pinned: true }), mk("fam"), mk("kid", { forkedFromId: "fam" })];
    const [g] = chatGroups(input(t, { dots: { dot: dot("done"), kid: dot("failed") }, activeId: "open" }));
    const ids = g!.rows.map((r) => r.thread.id);
    expect(ids).toEqual(expect.arrayContaining(["dot", "open", "pin", "fam", "kid"]));
    // The pinned one and 9 more, then the three that stay.
    expect(g!.more).toBe(3);
  });

  it("opening a chat of another project, or one with a dot, moves no row of the first ones", () => {
    const t = [...many(12), mk("b", { workspace: B })];
    const rows = (over: Partial<ListInput>) => chatGroups(input(t, over))[0]!.rows.map((r) => r.thread.id);
    const before = rows({ activeId: "a3", dots: { a5: dot("done") } });
    expect(rows({ activeId: "a5" })).toEqual(before);
    expect(rows({ activeId: "b" })).toEqual(before);
  });
});

describe("by status", () => {
  const t = [mk("w"), mk("f", { workspace: B }), mk("r"), mk("d"), mk("e"), mk("k", { forkedFromId: "e" })];
  const dots = { w: dot("waiting"), f: dot("failed"), r: dot("running"), d: dot("done") };

  it("most urgent group first, every project together, forks on their own", () => {
    expect(drawn(input(t, { by: "status", dots }))).toEqual(["waiting: w", "failed: f", "running: r", "done: d", "earlier: e k"]);
  });

  it("opening a chat puts its dot out; its row stays in its group until another chat is opened", () => {
    const { d: _, ...after } = dots;
    const held = holdStatus({ id: "w" }, "d", dots, after);
    expect(held).toEqual({ id: "d", state: "done" });
    expect(drawn(input(t, { by: "status", dots: after, activeId: "d", held }))).toContain("done: d");
    const later = holdStatus(held, "d", after, after);
    expect(later).toEqual(held);
    expect(drawn(input(t, { by: "status", dots: after, activeId: "e", held: holdStatus(later, "e", after, after) }))).toContain("earlier: d e k");
  });

  it("the open chat that ran is finished, not working", () => {
    const held = holdStatus({ id: "e", state: "running" }, "e", {}, {});
    expect(drawn(input([mk("e")], { by: "status", activeId: "e", held }))).toEqual(["done: e"]);
  });
});

describe("the rest", () => {
  it("what is folded over a chat opened from elsewhere", () => {
    const o = input([mk("a"), mk("f", { forkedFromId: "a" }), mk("b", { workspace: B })], { folded: new Set(["p:d:/work/site", chatKey("a")]) });
    expect(foldsOver(o, "f")).toEqual(["p:d:/work/shop", "c:a"]);
    expect(foldsOver(o, "b")).toEqual(["p:d:/work/site"]);
    expect(foldsOver(o, "gone")).toEqual([]);
  });

  it("search finds names and last words in every project, without accents, archived apart", () => {
    const t = [mk("a", { title: "Cửa sổ" }), mk("b", { workspace: B, preview: "đóng cửa SỔ", updatedAt: 3 }), mk("c", { title: "cua so", archived: true }), mk("d"), mk("e", { title: "cua so", lines: [] })];
    const r = findChats(t, " cua so ", (x) => x.title);
    expect(r.active.map((x) => x.id)).toEqual(["b", "a"]);
    expect(r.archived.map((x) => x.id)).toEqual(["c"]);
  });

  it("a broken or missing saved state starts by project with nothing folded", () => {
    expect(loadList(null)).toEqual({ by: "project", folded: [] });
    expect(loadList("{")).toEqual({ by: "project", folded: [] });
    expect(loadList('{"by":"status","folded":["p:x",3]}')).toEqual({ by: "status", folded: ["p:x"] });
  });

  it("time in words", () => {
    const at = (min: number) => ago(0, min * 60_000);
    expect([at(0.5), at(1), at(59), at(60), at(1439), at(1440), at(5000)]).toEqual([
      ["chats.ago.now", 0],
      ["chats.ago.minute", 1],
      ["chats.ago.minutes", 59],
      ["chats.ago.hour", 1],
      ["chats.ago.hours", 23],
      ["chats.ago.day", 1],
      ["chats.ago.days", 3],
    ]);
  });
});
