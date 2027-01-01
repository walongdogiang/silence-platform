import { describe, expect, it } from "vitest";
import type { ChatThread } from "./models";
import { restorePicks, withPhonePick } from "./phonePick";

const chat = (sessionId: string): ChatThread => ({ id: `t-${sessionId}`, sessionId, workspace: "w", title: "x", preview: "", updatedAt: 1, lines: [], cli: "claude", model: "claude-opus@cli", effort: "high" }) as ChatThread;

describe("the AI the phone picked (T-415.5)", () => {
  it("is the chat's now, on its own default model; other chats stay as they are", () => {
    const [a, b] = [chat("a"), chat("b")];
    const out = withPhonePick([a, b], { session_id: "a", cli: "codex", request: "1" });
    expect(out[0]).toMatchObject({ id: "t-a", cli: "codex", model: "auto", effort: "auto" });
    expect(out[1]).toBe(b);
    expect(withPhonePick([a], { session_id: "", cli: "codex", request: "1" })).toEqual([a]);
  });

  it("comes with the answer a page gets that was not there, unless a newer one came meanwhile", () => {
    const picks = [{ session_id: "a", cli: "codex", request: "1" }, { session_id: "b", cli: "agy", request: "2" }];
    const mark = (session_id: string, seq: number) => ({ type: "phone_pick", session_id, seq });
    expect(restorePicks({ seq: 5, phone_picks: picks }, [mark("a", 6), mark("b", 4)])).toEqual([picks[1]]);
    expect(restorePicks({ seq: 5 }, [])).toEqual([]);
  });
});
