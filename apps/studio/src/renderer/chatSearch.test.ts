import { describe, expect, it } from "vitest";
import { foldText, hitRows, messageQuery, searchScope, userLineAt, type SearchHit } from "./chatSearch";
import type { ChatLine, ChatThread } from "./models";

const thread = (id: string, over: Partial<ChatThread> = {}): ChatThread =>
  ({ id, title: id, preview: "", workspace: "D:/w", sessionId: `s-${id}`, lines: [{ kind: "user", text: "hi" }], updatedAt: 0, ...over }) as ChatThread;

const hit = (session_id: string): SearchHit => ({ session_id, msg: 0, role: "user", before: "", match: "hi", after: "", ts: "" });

describe("message search (T-180)", () => {
  it("searches from 2 characters, whitespace collapsed, capped at 200", () => {
    expect(messageQuery(" a ")).toBe("");
    expect(messageQuery("  sửa \n lỗi ")).toBe("sửa lỗi");
    expect(messageQuery("x".repeat(300))).toHaveLength(200);
  });

  it("scope = started chats of this workspace with a core session, archived included", () => {
    const scope = searchScope(
      [
        thread("a"),
        thread("b", { archived: true }),
        thread("c", { workspace: "D:/other" }),
        thread("d", { lines: [] }),
        thread("e", { lines: [], started: true }),
        thread("f", { sessionId: "" }),
      ],
      "D:/w",
    );
    expect([...scope.keys()]).toEqual(["s-a", "s-b", "s-e"]);
  });

  it("drops hits of chats no longer in the history", () => {
    const scope = searchScope([thread("a")], "D:/w");
    expect(hitRows([hit("s-a"), hit("s-gone")], scope).map((r) => r.thread.id)).toEqual(["a"]);
  });

  it("finds user message n among the lines", () => {
    const lines = [
      { kind: "user", text: "one" },
      { kind: "token", text: "reply" },
      { kind: "summary", text: "s", turns: 1 },
      { kind: "user", text: "two" },
    ] as ChatLine[];
    expect(userLineAt(lines, 0)).toBe(0);
    expect(userLineAt(lines, 1)).toBe(3);
    expect(userLineAt(lines, 2)).toBe(-1);
    expect(userLineAt(lines, -1)).toBe(-1);
  });

  it("folds like the core: case, accents, đ", () => {
    expect(foldText("Đã SỬA lỗi")).toBe("da sua loi");
  });
});
