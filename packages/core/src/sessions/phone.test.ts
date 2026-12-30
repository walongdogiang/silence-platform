// What the phone gets of a chat's events (T-327.1).
import { describe, expect, it } from "vitest";
import { ErrorCodes, RpcFailure } from "../api/jsonrpc.js";
import type { ClientEvent } from "./manager.js";
import { maskableLength, phoneEvent, phoneFailure, phoneHistory, phoneRecord, phoneStates, PhoneStream } from "./phone.js";

const say = (s: PhoneStream, ...pieces: string[]) => pieces.flatMap((text) => s.push({ type: "token", text })).map((e) => e.text);

describe("PhoneStream", () => {
  it("sends whole lines, and the rest when the message is complete, each once and in order", () => {
    const s = new PhoneStream();
    expect(say(s, "Hel", "lo.\nHow ", "are", " you")).toEqual(["Hello.\n"]);
    expect(s.end()).toEqual([{ type: "token", text: "How are you" }]);
    expect(s.end()).toEqual([]);
    expect(say(s, "x")).toEqual([]);
    expect(s.push({ type: "tool_start", call_id: "1", name: "shell", input: {} }).map((e) => e.type)).toEqual(["token", "tool_start"]);
  });

  it("keeps the text before and after a change of the list of steps apart, and sends a new list (T-348, T-327.7)", () => {
    for (const change of [{ type: "steps", steps: ["a"], current: 0, work: [null] }, { type: "tool_end", call_id: "1", name: "update_steps", ok: false, output: "no list" }] satisfies ClientEvent[]) {
      const s = new PhoneStream();
      const list = change.type === "steps" ? [change] : [];
      expect(s.push(change)).toEqual(list);
      say(s, "Read.");
      expect(s.push(change)).toEqual([{ type: "token", text: "Read." }, ...list]);
      expect(s.push(change)).toEqual(list);
      say(s, "Now", " the tests.");
      expect(s.end()).toEqual([{ type: "token", text: "\n\nNow the tests." }]);
      // Another tool call ends the text by itself.
      s.push(change);
      s.push({ type: "tool_start", call_id: "2", name: "shell", input: {} });
      say(s, "Done.");
      expect(s.end()).toEqual([{ type: "token", text: "Done." }]);
    }
  });

  it("keeps a name together with the value on the next line, and a key in one piece", () => {
    for (const head of ["token:", '"password":', "secret =", "Authorization: Bearer", "**API key**"]) expect(maskableLength(`fine\n${head}\n\n`), head).toBe(5);
    expect(maskableLength("token:\nabc\n")).toBe(11);
    const s = new PhoneStream();
    const key = "-----BEGIN PRIVATE KEY-----\nTUlJRXZR\n-----END PRIVATE KEY-----\n";
    const out = say(s, "Look:\nhere\n", ...key.match(/[\s\S]{1,7}/g)!, "after\n").join("");
    expect(out).not.toContain("TUlJRXZR");
    expect(out).toMatch(/^Look:\nhere\n[\s\S]*after\n$/);
  });

  it("a card of a side AI does not cut the line in two; thinking is told once, without its words", () => {
    const s = new PhoneStream();
    say(s, "password: hunt");
    expect(s.push({ type: "permission_expired", request_id: "p" }).map((e) => e.type)).toEqual(["permission_expired"]);
    expect(say(s, "er2hunter2\n").join("")).toContain("[REDACTED]");
    // The clock of a step stops and goes on with the card (T-396).
    say(s, "password: hunt");
    expect(s.push({ type: "steps", steps: ["a"], current: 0, work: [null], clock: true })).toEqual([{ type: "steps", steps: ["a"], current: 0, work: [null] }]);
    const rest = say(s, "er2hunter2\n").join("");
    expect(rest).toContain("[REDACTED]");
    expect(rest).not.toMatch(/^\n/);
    expect(s.push({ type: "thinking", text: "plan" })).toEqual([{ type: "thinking", text: "" }]);
    expect(s.push({ type: "thinking", text: "more" })).toEqual([]);
  });

  it("keeps its place while no phone listens", () => {
    const s = new PhoneStream();
    expect(s.push({ type: "token", text: "one\ntwo" }, false)).toEqual([]);
    expect(say(s, " more\n")).toEqual(["two more\n"]);
  });
});

describe("phoneEvent", () => {
  it("sends only the kinds and fields the app has a use for", () => {
    expect(phoneEvent({ type: "diff", path: "a", before: "", after: "" })).toBeNull();
    expect(phoneEvent({ type: "trace", event: "ready", detail: { x: 1 } })).toBeNull();
    expect(phoneEvent({ type: "tool_start", call_id: "1", name: "write", input: { file_path: "a.ts", content: "all of it" } })).toEqual({ type: "tool_start", call_id: "1", name: "write", input: { file_path: "a.ts" } });
    const card = { type: "permission", request_id: "p", name: "Edit", input: { itemId: "1" }, reason: "r", risk: { tier: "ask", level: "caution", codes: ["X"], impact: { undoable: true } }, edit_path: "a.ts" } as unknown as ClientEvent;
    expect(phoneEvent(card)).toEqual({ type: "permission", request_id: "p", name: "Edit", input: {}, computer: "tool", reason: "r", risk: { level: "caution", impact: { undoable: true }, code: "X" }, edit_path: "a.ts" });
  });
});

describe("the steps and the files of a turn (T-327.7)", () => {
  it("masks the steps, wherever they go", () => {
    const step = "Set password=hunter2hunter2";
    const work = [{ ms: 5, since: 9, files: ["a.ts"], commands: [{ text: "x", ok: true }] }];
    const masked = { steps: ["Set [REDACTED]"], current: 0, intro: "Set [REDACTED]", work: [{ ms: 5, since: 9 }] };
    expect(phoneEvent({ type: "steps", steps: [step], current: 0, intro: step, work })).toEqual({ type: "steps", ...masked });
    const states = { chats: [{ session_id: "a", state: "running" as const, steps: { current: 0, total: 1, text: step } }], cards: [] };
    expect(phoneStates(states).chats[0]!.steps).toEqual({ current: 0, total: 1, text: "Set [REDACTED]" });
    expect(phoneHistory({ records: [], running: true, questions: [], permissions: [], next: { cli: "claude" }, waiting: [], steps: { steps: [step], current: 0, intro: step, work } }).steps).toEqual(masked);
  });

  it("gives the files of a turn with what is worth a look, the first ones of many, and nothing for none", () => {
    const at = { v: 1, seq: 1, ts: "t", type: "turn_files" as const, turn: 2 };
    const file = (path: string, change: "added" | "modified" | "deleted", more = {}) => ({ path, change, by: "tool" as const, added: 2, removed: 1, ...more });
    const got = phoneRecord({ ...at, files: [file("src/a.ts", "modified"), file("src/b.ts", "deleted"), file("src/a.test.ts", "modified"), file("src/new.test.ts", "added"), file("src/old.test.ts", "deleted"), file("package.json", "modified"), file("scripts/x.mjs", "added"), file("l", "added", { kind: "symlink" })] });
    expect(got).toMatchObject({ type: "turn_files", turn: 2, total: 8, added: 16, removed: 8, look: { deleted: 1, tests: 2, packages: 1, runs: 2 } });
    expect((got!.files as Array<{ why?: string }>).map((f) => f.why)).toEqual([undefined, "deleted", "tests", undefined, "tests", "packages", "runs", "runs"]);
    expect(got!.files).toContainEqual({ path: "src/a.ts", change: "modified", added: 2, removed: 1 });
    expect(phoneRecord({ ...at, files: [] })).toBeNull();
    // A chat of before has no counts.
    expect(phoneRecord({ ...at, files: [{ path: "a password=hunter2hunter2", change: "added", by: "other" }] })).toEqual({ v: 1, seq: 1, ts: "t", type: "turn_files", turn: 2, total: 1, files: [{ path: "a [REDACTED]", change: "added" }] });
    const many = phoneRecord({ ...at, files: Array.from({ length: 400 }, (_, i) => file(`f${i}`, "deleted")) })!;
    expect([(many.files as unknown[]).length, many.total, many.removed, many.look]).toEqual([300, 400, 400, { deleted: 400 }]);
  });
});

describe("phoneFailure", () => {
  it("masks the words and keeps of the details only the code", () => {
    const e = phoneFailure(new RpcFailure(ErrorCodes.InvalidRequest, "token=abcdefghijkl", { code: "chats_off", review: { command: "x" } }));
    expect([e.code, e.message, e.data]).toEqual([ErrorCodes.InvalidRequest, "[REDACTED]", { code: "chats_off" }]);
  });
});

it("the phone's history says what is cached of the chat (T-387)", () => {
  const cache = { at: 1, ttl_ms: 5, read: 1, total: 2, model: "opus" };
  const h = { records: [], running: false, questions: [], permissions: [], next: { cli: "claude" }, waiting: [] };
  expect(phoneHistory({ ...h, cache }).cache).toEqual(cache);
  expect(phoneHistory(h)).not.toHaveProperty("cache");
});
