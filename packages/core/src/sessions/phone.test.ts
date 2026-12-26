// What the phone gets of a chat's events (T-327.1).
import { describe, expect, it } from "vitest";
import { ErrorCodes, RpcFailure } from "../api/jsonrpc.js";
import type { ClientEvent } from "./manager.js";
import { maskableLength, phoneEvent, phoneFailure, PhoneStream } from "./phone.js";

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

  it("keeps the text before and after a change of the list of steps apart, and does not send the list (T-348)", () => {
    for (const change of [{ type: "steps", steps: ["a"], current: 0 }, { type: "tool_end", call_id: "1", name: "update_steps", ok: false, output: "no list" }] satisfies ClientEvent[]) {
      const s = new PhoneStream();
      expect(s.push(change)).toEqual([]);
      say(s, "Read.");
      expect(s.push(change)).toEqual([{ type: "token", text: "Read." }]);
      expect(s.push(change)).toEqual([]);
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

describe("phoneFailure", () => {
  it("masks the words and keeps of the details only the code", () => {
    const e = phoneFailure(new RpcFailure(ErrorCodes.InvalidRequest, "token=abcdefghijkl", { code: "chats_off", review: { command: "x" } }));
    expect([e.code, e.message, e.data]).toEqual([ErrorCodes.InvalidRequest, "[REDACTED]", { code: "chats_off" }]);
  });
});
