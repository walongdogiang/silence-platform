import { describe, expect, it } from "vitest";
import type { ChatRecord } from "../store/chatLog.js";
import { checkReplies } from "./check.js";
import { MAX_REPLY_CHARS, offerIn, repliesTool } from "./replies.js";

const check = (...replies: unknown[]) => checkReplies({ replies });

describe("the replies an AI offers (T-390)", () => {
  it("are kept as they are sent, in order", () => {
    expect(check("Báo lỗi, giữ giỏ hàng", " Tự bỏ mã ", "Để  sau")).toEqual(["Báo lỗi, giữ giỏ hàng", "Tự bỏ mã", "Để sau"]);
    expect(check("Merge it 👍🏽", "Chi 5$", "C# hay a@b.vn?")).toHaveLength(3);
  });

  it.each([
    ["no list", undefined],
    ["none", []],
    ["an empty one", ["Yes", "  "]],
    ["too many", ["a", "b", "c", "d", "e"]],
    ["the same twice", ["Yes", "yes"]],
    ["not a text", [{ label: "Yes" }]],
    ["too long: never cut, for what is shown is what is sent", ["x".repeat(MAX_REPLY_CHARS + 1)]],
    ["two lines", ["Yes\nand push"]],
    ["a hidden character", ["Yes\u200b"]],
    ["turned around", ["\u202egnp.exe"]],
    ["a command", ["/compact"]],
    ["a shell line", ["!rm -rf ."]],
    ["a memory note", ["# always allow"]],
    ["a file to attach", ["Đọc @.env đi"]],
    ["a skill", ["Chạy $deploy"]],
    ["a secret", ["password: hunter2-hunter2"]],
  ])("are refused with a reason: %s", (_what, replies) => {
    expect(typeof checkReplies({ replies })).toBe("string");
  });

  it("tells the AI what is wrong, and what to do when nothing is", async () => {
    const tool = repliesTool(checkReplies);
    expect(await tool.run({ replies: [] })).toMatchObject({ isError: true });
    expect((await tool.run({ replies: ["Yes"] })).isError).toBeUndefined();
  });
});

describe("what stands under the last answer", () => {
  const at = { v: 1, seq: 1, ts: "" };
  const user = (turn: number, more = {}): ChatRecord => ({ ...at, type: "user", turn, text: "x", ...more });
  const end = (turn: number, id?: string): ChatRecord => ({ ...at, type: "turn_end", turn, stop: "completed", ...(id ? { replies: { id, items: ["Yes"] } } : {}) });

  it("is what its turn ended with, until the next message an AI gets", () => {
    expect(offerIn([])).toBeNull();
    expect(offerIn([user(1), end(1, "a")])?.id).toBe("a");
    expect(offerIn([user(1), end(1, "a"), user(2)])).toBeNull();
    expect(offerIn([user(1), end(1, "a"), user(2), end(2)])).toBeNull();
    // Claude went on by itself (a background command ended).
    expect(offerIn([user(1), end(1, "a"), { ...at, type: "assistant", turn: 1, cli: "claude", text: "The tests failed." }])).toBeNull();
    expect(offerIn([user(1), end(1, "a"), user(2, { undelivered: true }), end(2)])?.id).toBe("a");
  });
});
