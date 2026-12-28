import { describe, expect, it } from "vitest";
import type { ListInput } from "./chatList";
import { chatGroups, chatKey } from "./chatList";
import { listedIds } from "./chatListState";
import type { ChatThread } from "./models";

const chat = (id: string, workspace: string, over: Partial<ChatThread> = {}): ChatThread => ({ id, sessionId: `s-${id}`, workspace, title: id, preview: "", updatedAt: 100 - id.charCodeAt(0), lines: [], started: true, ...over });
const threads = [chat("a", "D:/one"), chat("b", "D:/one", { forkedFromId: "a" }), chat("c", "D:/two"), chat("d", "D:/three"), chat("e", "D:/one", { archived: true }), chat("f", "D:/one", { started: false })];
const input = (over: Partial<ListInput> = {}): ListInput => ({ threads, by: "project", archived: false, dots: {}, activeId: "", workspace: "D:/one", order: [], folded: new Set(), long: new Set(), ...over });

describe("listedIds: what Ctrl+Tab goes through (T-372.5)", () => {
  it("every project, top to bottom, forks under their chat; no archived chat and none without a message", () => {
    const ids = listedIds(input());
    expect(ids).toEqual(chatGroups(input()).flatMap((g) => g.rows.map((r) => r.thread.id)));
    expect([...ids].sort()).toEqual(["a", "b", "c", "d"]);
    expect(ids.indexOf("b")).toBe(ids.indexOf("a") + 1);
  });
  it("not what is folded away", () => {
    const two = chatGroups(input()).find((g) => g.path === "D:/two")!.key;
    expect(listedIds(input({ folded: new Set([two, chatKey("a")]) })).sort()).toEqual(["a", "d"]);
  });
});
