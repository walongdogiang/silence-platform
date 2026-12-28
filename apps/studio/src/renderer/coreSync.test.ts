import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { markRemoved, markSaved, savedSince, syncLines, unmarkRemoved, wasRemoved } from "./coreSync";
import { planningStep } from "./chatMeta";
import type { ChatLine } from "./models";
import type { ChatRecordLite } from "./types";

const T0 = 1_700_000_000_000;
const ts = (s: number) => new Date(T0 + s * 1000).toISOString();
const LATER = T0 + 1_000_000;
/** What the core has of a turn sent at second `s`. */
const turn = (text: string, s: number, stop = "completed"): ChatRecordLite[] => [
  { type: "user", ts: ts(s), text },
  { type: "assistant", ts: ts(s + 1), text: `Re: ${text}` },
  { type: "turn_end", ts: ts(s + 2), stop },
];
const cut = (s: number): ChatRecordLite => ({ type: "rewind", ts: ts(s) });
const user = (text: string, s: number): ChatLine => ({ kind: "user", text, at: T0 + s * 1000 });
/** What `send` writes below each message; an answer takes its place. */
const planning: ChatLine = { kind: "narrate", ...planningStep() };
const step: ChatLine = { kind: "narrate", verb: "Read", detail: "a.ts" };
/** The same turn on the screen, with a step the core's answer does not have. */
const shown = (text: string, s: number): ChatLine[] => [user(text, s), step, { kind: "token", text: `Re: ${text}` }, { kind: "worked", ms: 2000, at: T0 + (s + 2) * 1000 }];
const users = (xs: ChatLine[]) => xs.flatMap((l) => (l.kind === "user" ? [l.text] : []));
const texts = (xs: ChatLine[]) => xs.flatMap((l) => (l.kind === "user" || l.kind === "token" ? [l.text] : []));

describe("syncLines (T-381)", () => {
  it("nothing missing: the same lines", () => {
    const xs = [...shown("a", 0), ...shown("b", 10)];
    expect(syncLines(xs, [...turn("a", 0), ...turn("b", 10)], LATER)).toBe(xs);
    expect(syncLines([], [], LATER)).toEqual([]);
  });

  it("adds the messages that were not saved, and the rest of an answer, and keeps the steps", () => {
    expect(texts(syncLines([], [...turn("a", 0), ...turn("b", 10)], LATER))).toEqual(["a", "Re: a", "b", "Re: b"]);
    const half: ChatLine[] = [...shown("a", 0), user("b", 10), step, { kind: "token", text: "Re:" }];
    const out = syncLines(half, [...turn("a", 0), ...turn("b", 10), ...turn("c", 20)], LATER);
    expect(texts(out)).toEqual(["a", "Re: a", "b", "Re: b", "c", "Re: c"]);
    expect(out.filter((l) => l === step)).toHaveLength(2);
    expect(out.filter((l) => l.kind === "worked")).toHaveLength(3);
    expect(syncLines(out, [...turn("a", 0), ...turn("b", 10), ...turn("c", 20)], LATER)).toBe(out);
  });

  it("takes out what a rewind cut; a message sent after it stays", () => {
    const old = [...shown("a", 0), ...shown("b", 10), ...shown("c", 20)];
    expect(users(syncLines(old, [...turn("a", 0), cut(30)], LATER))).toEqual(["a"]);
    expect(users(syncLines(old, [cut(30)], LATER))).toEqual([]);
    expect(users(syncLines([...old, user("d", 40)], [...turn("a", 0), cut(30)], LATER))).toEqual(["a", "d"]);
    expect(texts(syncLines(old, [...turn("a", 0), cut(30), ...turn("d", 40)], LATER))).toEqual(["a", "Re: a", "d", "Re: d"]);
  });

  it("Retry: the same message again is not taken for the old one", () => {
    const again: ChatRecordLite[] = [{ type: "user", ts: ts(31), text: "b" }, { type: "assistant", ts: ts(32), text: "Better." }, { type: "turn_end", ts: ts(33), stop: "completed" }];
    expect(texts(syncLines([...shown("a", 0), ...shown("b", 10)], [...turn("a", 0), cut(30), ...again], LATER))).toEqual(["a", "Re: a", "b", "Better."]);
  });

  it("leaves a rewind that is on the screen already, several of them too", () => {
    const xs = [...shown("a", 0), ...shown("d", 40)];
    expect(syncLines(xs, [...turn("a", 0), cut(30), ...turn("d", 40)], LATER)).toBe(xs);
    expect(syncLines(xs, [...turn("a", 0), cut(30), ...turn("d", 40), cut(60)], LATER)).toBe(xs);
    const summed: ChatLine[] = [{ kind: "summary", text: "s", turns: 2, at: T0 + 25_000 }, ...shown("d", 40)];
    expect(syncLines(summed, [...turn("a", 0), ...turn("b", 10), cut(30), ...turn("d", 40)], LATER)).toBe(summed);
  });

  it("does not guess when the messages are others: a chat from outside, or from before the core kept them", () => {
    const xs = [...shown("x", 0), ...shown("y", 10), ...shown("a", 20)];
    expect(syncLines(xs, [...turn("a", 20), cut(30)], LATER)).toBe(xs);
    expect(syncLines(xs, [...turn("a", 20), ...turn("b", 40)], LATER)).toBe(xs);
  });

  it("a message that never reached the core stays, and is not counted", () => {
    const failed: ChatLine[] = [user("lost", 5), { kind: "error", message: "the core is not running" }];
    const xs = [...shown("a", 0), ...failed, ...shown("b", 10)];
    expect(syncLines(xs, [...turn("a", 0), ...turn("b", 10)], LATER)).toBe(xs);
    expect(users(syncLines(xs, [...turn("a", 0), ...turn("b", 10), ...turn("c", 20)], LATER))).toEqual(["a", "lost", "b", "c"]);
  });

  it("a message sent again after it did not reach the core: the core's is the second one", () => {
    const failed: ChatLine[] = [user("fix it", 5), planning, { kind: "error", message: "the core is not running" }];
    const xs = [...failed, ...shown("fix it", 10)];
    expect(users(syncLines(xs, [...turn("fix it", 10), ...turn("next", 20)], LATER))).toEqual(["fix it", "fix it", "next"]);
    // The core has both when the first one got as far as it.
    const both = [...turn("fix it", 5, "error"), ...turn("fix it", 10)];
    expect(syncLines(xs, both, LATER)).toBe(xs);
    expect(users(syncLines(xs, [...both, ...turn("next", 20)], LATER))).toEqual(["fix it", "fix it", "next"]);
    expect(users(syncLines(xs, [...turn("fix it", 10), cut(30)], LATER))).toEqual(["fix it", "fix it"]);
    // Out of quota, cut off, stopped: the core got it, whatever its end is called.
    for (const stop of ["quota", "lost", "interrupted"]) {
      const got = [...turn("fix it", 5, stop), ...turn("fix it", 10)];
      expect(syncLines(xs, got, LATER)).toBe(xs);
      expect(users(syncLines([...xs, ...shown("y", 20)], [...got, cut(30)], LATER))).toEqual(["fix it", "fix it"]);
    }
  });

  it("a message that failed in the core and was sent again: both are there, whatever the clock says", () => {
    const failed = (s: number): ChatLine[] => [user("go on", s), planning, { kind: "worked", ms: 1, at: T0 }, { kind: "error", message: "out of quota" }];
    for (const stop of ["error", "quota", "lost", "interrupted"]) {
      // A fork: the core wrote all of it down when it was copied, the page keeps when it was sent.
      const xs = [...failed(0), ...shown("go on", 60)];
      const copied = [...turn("go on", 500, stop), ...turn("go on", 500)];
      expect(syncLines(xs, copied, LATER)).toBe(xs);
      expect(users(syncLines(xs, [...copied, ...turn("next", 600)], LATER))).toEqual(["go on", "go on", "next"]);
      // Written down as it failed, and sent again a second later.
      const quick = [...failed(0), ...shown("go on", 101)];
      expect(syncLines(quick, [...turn("go on", 100, stop), ...turn("go on", 101)], LATER)).toBe(quick);
      // The second one was cut.
      expect(users(syncLines(quick, [...turn("go on", 100, stop), cut(200)], LATER))).toEqual(["go on"]);
    }
  });

  it("the same message three times, one of which never reached the core", () => {
    const failed = (s: number): ChatLine[] => [user("go on", s), planning, { kind: "error", message: "failed" }];
    const xs = [...failed(0), ...failed(10), ...shown("go on", 20)];
    const recs = [...turn("go on", 10, "quota"), ...turn("go on", 20)];
    expect(syncLines(xs, recs, LATER)).toBe(xs);
    expect(users(syncLines(xs, [...recs, ...turn("next", 30)], LATER))).toEqual(["go on", "go on", "go on", "next"]);
    // Killed before the one that got there was saved.
    expect(texts(syncLines(failed(0), turn("go on", 20), LATER))).toEqual(["go on", "go on", "Re: go on"]);
    const limit: ChatLine[] = [user("go on", 10), planning, { kind: "worked", ms: 1, at: T0 }, { kind: "error", message: "out of quota" }];
    expect(texts(syncLines([...failed(0), ...limit], recs, LATER))).toEqual(["go on", "go on", "go on", "Re: go on"]);
    // Only the first one was saved.
    expect(users(syncLines(failed(10), recs, LATER))).toEqual(["go on", "go on"]);
  });

  it("an error below a turn that was answered: the core could not start, a check could not run, the AI got past a limit", () => {
    const xs: ChatLine[] = [...shown("a", 0), { kind: "error", message: "Core: it did not start" }];
    expect(syncLines(xs, turn("a", 0), LATER)).toBe(xs);
    expect(users(syncLines(xs, [...turn("a", 0), ...turn("b", 10)], LATER))).toEqual(["a", "b"]);
    const two = [...xs, ...shown("b", 10)];
    expect(syncLines(two, [...turn("a", 0), ...turn("b", 10)], LATER)).toBe(two);
    expect(users(syncLines(two, [...turn("a", 0), cut(20)], LATER))).toEqual(["a"]);
    // Saved at the limit, before the answer came.
    const limit: ChatLine[] = [user("a", 0), planning, { kind: "worked", ms: 1, at: T0 }, { kind: "error", message: "limit" }];
    const got = syncLines(limit, turn("a", 0), LATER);
    expect(got.map((l) => l.kind)).toEqual(["user", "narrate", "token", "worked", "error"]);
    expect(texts(got)).toEqual(["a", "Re: a"]);
    expect(syncLines(got, turn("a", 0), LATER)).toBe(got);
    // The AI had said something by then, or was saying it.
    const recs: ChatRecordLite[] = [{ type: "user", ts: ts(0), text: "a" }, { type: "assistant", ts: ts(1), text: "Let me look." }, { type: "assistant", ts: ts(5), text: "It is the port. Change it." }, { type: "turn_end", ts: ts(6), stop: "completed" }];
    const end: ChatLine[] = [{ kind: "worked", ms: 1, at: T0 }, { kind: "error", message: "limit" }];
    const said = (xs: ChatLine[]) => texts(xs).slice(1).join(" ").replace(/\s+/g, " ");
    for (const before of [
      [user("a", 0), { kind: "token", text: "Let me look." }, step, ...end],
      [user("a", 0), ...end.slice(0, 1), { kind: "token", text: "Let me look." }, step, ...end.slice(1)],
      [user("a", 0), { kind: "token", text: "Let me look." }, step, ...end, { kind: "token", text: "It is the po" }],
    ] as ChatLine[][]) {
      const after = syncLines(before, recs, LATER);
      expect(said(after)).toBe("Let me look. It is the port. Change it.");
      // Stopped by the user later on; and with what Claude itself said of the limit, which the card says already.
      const [u, a, b] = recs as [ChatRecordLite, ChatRecordLite, ChatRecordLite];
      expect(syncLines(before, [u, a, { type: "assistant", ts: ts(2), text: "API Error: 429", notice: true }, b, { type: "turn_end", ts: ts(6), stop: "interrupted" }], LATER)).toEqual(after);
      expect(syncLines(after, recs, LATER)).toBe(after);
    }
  });

  it("what the AI's program said of an error is filled in when the card for it was not saved", () => {
    const recs: ChatRecordLite[] = [{ type: "user", ts: ts(0), text: "a" }, { type: "assistant", ts: ts(1), text: "You've hit your limit", notice: true }, { type: "turn_end", ts: ts(2), stop: "quota" }];
    const got = syncLines([user("a", 0), planning], recs, LATER);
    expect(texts(got)).toEqual(["a", "You've hit your limit"]);
    expect(syncLines(got, recs, LATER)).toBe(got);
    const card: ChatLine[] = [user("a", 0), planning, { kind: "error", message: "usage limit reached" }];
    expect(syncLines(card, recs, LATER)).toBe(card);
  });

  it("a message that never reached the core does not get the answer of the one above it", () => {
    const xs: ChatLine[] = [...shown("a", 0), user("b", 10), planning, { kind: "error", message: "failed" }];
    expect(syncLines(xs, turn("a", 0), LATER)).toBe(xs);
    expect(texts(syncLines(xs, [...turn("a", 0), ...turn("c", 20)], LATER))).toEqual(["a", "Re: a", "b", "c", "Re: c"]);
  });

  it("a message that is all masked is no other message", () => {
    const recs: ChatRecordLite[] = [{ type: "user", ts: ts(0), text: "[REDACTED]" }, { type: "assistant", ts: ts(1), text: "Taken." }];
    expect(texts(syncLines([user("sk-ant-123", 0)], recs, LATER))).toEqual(["sk-ant-123", "Taken."]);
    for (const key of ["token: 12345678abc", "password=hunter22 \n api_key: abcdefgh1", "Bearer abcdefghijkl1234", "-----BEGIN KEY-----\nabc\n-----END KEY-----"])
      expect(texts(syncLines([user(key, 0)], recs, LATER))).toEqual([key, "Taken."]);
    for (const text of ["something else entirely", "continue", "ok", "hello"]) {
      const other = [user(text, 0)];
      expect(syncLines(other, recs, LATER)).toBe(other);
    }
  });

  it("knows a message by what is not masked in it, and one with pictures by its text", () => {
    const xs = [user("use sk-123 (not a real one)", 0)];
    expect(texts(syncLines(xs, [{ type: "user", ts: ts(0), text: "use [REDACTED] (not a real one)" }, { type: "assistant", ts: ts(1), text: "Key [REDACTED] taken." }], LATER))).toEqual(["use sk-123 (not a real one)", "Key [REDACTED] taken."]);
    const pics = [user("look\n\n(2 pictures)", 0)];
    expect(users(syncLines(pics, [{ type: "user", ts: ts(0), text: "look", images: 2 }, ...turn("b", 10)], LATER))).toEqual(["look\n\n(2 pictures)", "b"]);
  });

  it("a very long message, masked or not, and one that only begins like it", () => {
    const long = "GET /a (b) [c] 1.2 ".repeat(10_000);
    const xs = [user(`${long}key-1 end`, 0)];
    const rec = (text: string, more: object = {}): ChatRecordLite[] => [{ type: "user", ts: ts(0), text, ...more }, ...turn("b", 10)];
    expect(users(syncLines(xs, rec(`${long}key-1 end`), LATER))).toHaveLength(2);
    expect(users(syncLines(xs, rec(`${long}[REDACTED] end`), LATER))).toHaveLength(2);
    expect(syncLines(xs, rec(long), LATER)).toBe(xs);
    expect(syncLines(xs, rec(`${long}[REDACTED] other`), LATER)).toBe(xs);
  });

  it("a message sent before the core was up goes below what the page had lost", () => {
    const xs = [...shown("a", 0), user("c", 50)];
    const loaded = T0 + 45_000;
    expect(users(syncLines(xs, [...turn("a", 0), ...turn("b", 10)], loaded))).toEqual(["a", "b", "c"]);
    expect(users(syncLines(xs, [...turn("a", 0), ...turn("b", 10), ...turn("c", 55)], loaded))).toEqual(["a", "b", "c"]);
  });

  it("what is sent while the core is asked is there once", () => {
    const xs = [...shown("a", 0), user("now", 50)];
    expect(users(syncLines(xs, [...turn("a", 0), ...turn("b", 10), { type: "user", ts: ts(51), text: "now" }], T0 + 45_000))).toEqual(["a", "b", "now"]);
  });

  it("a turn that runs tells its answer itself", () => {
    const xs = [...shown("a", 0), user("b", 10)];
    const recs = [...turn("a", 0), ...turn("b", 10).slice(0, 2)];
    expect(syncLines(xs, recs, LATER, true)).toBe(xs);
    expect(texts(syncLines(xs, recs, LATER))).toEqual(["a", "Re: a", "b", "Re: b"]);
  });
});

describe("where to look from", () => {
  beforeEach(() => {
    const kept = new Map<string, string>();
    vi.stubGlobal("localStorage", { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v) });
  });
  afterEach(() => vi.unstubAllGlobals());
  it("all when no list was saved, nothing for a list of an older build, else a while before the last save", () => {
    expect(savedSince(true, 1e12)).toBe(1e12);
    expect(savedSince(false, 1e12)).toBe(0);
    markSaved(1e12);
    expect(savedSince(true, 2e12)).toBe(1e12 - 300_000);
  });
  it("still all when the page saved a list but never heard from the core", () => {
    savedSince(false, 1e12);
    expect(savedSince(true, 1e12)).toBe(0);
  });
  it("a chat that is back is not taken for deleted", () => {
    markRemoved("a");
    markRemoved("b");
    unmarkRemoved("a");
    expect([wasRemoved("a"), wasRemoved("b")]).toEqual([false, true]);
  });
  it("a deleted chat is remembered, the last hundred of them", () => {
    markRemoved("s-0");
    expect([wasRemoved("s-0"), wasRemoved("s-1")]).toEqual([true, false]);
    for (let i = 1; i <= 100; i++) markRemoved(`s-${i}`);
    expect([wasRemoved("s-0"), wasRemoved("s-100")]).toEqual([false, true]);
  });
});
