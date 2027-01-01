import { describe, expect, it } from "vitest";
import { clearDrafts, dropDraft, EMPTY_DRAFT, loadAnswer, loadChatDraft, loadDraft, newRequestId, saveAnswer, saveChatDraft, saveDraft, loadSay, saveSay } from "./drafts";

function memory(): Storage {
  const s = {} as Record<string, unknown>;
  const hide = (name: string, value: unknown) => Object.defineProperty(s, name, { value, enumerable: false });
  hide("getItem", (k: string) => (k in s ? s[k] : null));
  hide("setItem", (k: string, v: string) => (s[k] = v));
  hide("removeItem", (k: string) => delete s[k]);
  return s as unknown as Storage;
}

describe("drafts of away jobs (T-280.7)", () => {
  it("are there again after the app was closed, one for each project", () => {
    const store = memory();
    const d = { goal: "Do it", criteria: ["a", ""], cli: "codex" as const, defaultModel: true, sent: { id: "ab12", at: 5 } };
    saveDraft(store, "p1", d);
    expect(loadDraft(store, "p1")).toEqual(d);
    saveDraft(store, "p1", { ...d, cli: "agy" });
    expect(loadDraft(store, "p1").cli).toBe("agy");
    expect(loadDraft(store, "p2")).toEqual(EMPTY_DRAFT);
    dropDraft(store, "p1");
    expect(loadDraft(store, "p1")).toEqual(EMPTY_DRAFT);
    for (const bad of ["{", "5", '{"goal":1}', '{"goal":"x","criteria":[]}']) {
      store.setItem("silence.remote.draft.job.p1", bad);
      expect(loadDraft(store, "p1"), bad).toEqual(EMPTY_DRAFT);
    }
  });

  it("keep what is written for a new chat, and what was sent of it (T-327.5)", () => {
    const store = memory();
    expect(loadChatDraft(store)).toEqual({ text: "" });
    saveChatDraft(store, { text: "Fix it", sent: { id: "ab12", at: 5 } });
    expect(loadChatDraft(store)).toEqual({ text: "Fix it", sent: { id: "ab12", at: 5 } });
    expect(loadDraft(store, "p1"), "a job's draft is another one").toEqual(EMPTY_DRAFT);
    saveChatDraft(store, { text: "" });
    expect(Object.keys(store)).toEqual([]);
    for (const bad of ["{", "5", '{"text":1}']) {
      store.setItem("silence.remote.draft.chat", bad);
      expect(loadChatDraft(store), bad).toEqual({ text: "" });
    }
    clearDrafts(store);
    expect(Object.keys(store)).toEqual([]);
  });

  it("never put the answer to one question under the next", () => {
    const store = memory();
    saveAnswer(store, "j1", "t1", "the blue one");
    expect(loadAnswer(store, "j1", "t1")).toBe("the blue one");
    expect(loadAnswer(store, "j1", "t2")).toBe("");
  });

  it("go with the pairing, and nothing else does", () => {
    const store = memory();
    saveDraft(store, "p1", EMPTY_DRAFT);
    saveAnswer(store, "j1", "t1", "x");
    store.setItem("other", "stays");
    clearDrafts(store);
    expect(Object.keys(store)).toEqual(["other"]);
  });

  it("get ids the core takes", () => {
    const id = newRequestId();
    expect(id).toMatch(/^[0-9a-f-]{8,64}$/);
    expect(newRequestId()).not.toBe(id);
  });
});

describe("what is written in a chat (T-327.6)", () => {
  it("is kept with the message nobody knows the end of, per chat; nothing left is nothing kept", () => {
    const kept: Record<string, string> = {};
    const store = { getItem: (k: string) => kept[k] ?? null, setItem: (k: string, v: string) => void (kept[k] = v), removeItem: (k: string) => void delete kept[k] };
    const d = { text: "next", images: 2, sent: { id: "ab", text: "first", images: 1, replyTo: "offer", goOn: "codex" } };
    saveSay(store, "a", d);
    expect(loadSay(store, "a")).toEqual(d);
    expect(loadSay(store, "b")).toEqual({ text: "" });
    saveSay(store, "a", { text: "", images: 0 });
    expect(kept).toEqual({});
    kept["silence.remote.draft.say.a"] = "{";
    expect(loadSay(store, "a")).toEqual({ text: "" });
  });
});
