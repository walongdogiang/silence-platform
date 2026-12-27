import { describe, expect, it } from "vitest";
import { withMissing } from "./cutOff";
import type { ChatLine } from "./models";

const user: ChatLine = { kind: "user", text: "fix it" };
const token = (text: string): ChatLine => ({ kind: "token", text });
const step: ChatLine = { kind: "sys", text: "a step" };
const cut = (...answers: string[]) => ({ text: "fix it", answers });

describe("withMissing (T-359)", () => {
  it("adds what Studio had not saved, and keeps the steps", () => {
    expect(withMissing([user, token("Looking."), step], cut("Looking.", "Now the fix."))).toEqual([user, token("Looking."), step, token("Now the fix.")]);
    expect(withMissing([user], cut("Looking.", "Now the fix."))).toEqual([user, token("Looking.\n\nNow the fix.")]);
  });

  it("completes a sentence that was cut in the middle", () => {
    expect(withMissing([user, step, token("Now the f")], cut("Now the fix."))).toEqual([user, step, token("Now the fix.")]);
  });

  it("completes one that follows another message in the same line", () => {
    expect(withMissing([user, token("First.Now the f")], cut("First.", "Now the fix."))).toEqual([user, token("First.Now the fix.")]);
    expect(withMissing([user, token("Looking at a")], cut("Looking at a", "a new file."))).toEqual([user, token("Looking at a\n\na new file.")]);
  });

  it("does not take the end of a bold sentence for the start of the next one", () => {
    expect(withMissing([user, token("**Looks good.**")], cut("**Looks good.**", "**Next** step"))).toEqual([user, token("**Looks good.**\n\n**Next** step")]);
  });

  it("goes before the card that says the core stopped", () => {
    const error: ChatLine = { kind: "error", message: "stopped" };
    expect(withMissing([user, step, error], cut("Hi."))).toEqual([user, step, token("Hi."), error]);
  });

  it("gives the same lines back when nothing is missing, a secret is masked or it is about another message", () => {
    const all = [user, token("Looking.\n\nNow  the fix.")];
    expect(withMissing(all, cut("Looking.", "Now the fix."))).toBe(all);
    const key = [user, token("The key is sk-123, keep it.")];
    expect(withMissing(key, cut("The key is [REDACTED], keep it."))).toBe(key);
    expect(withMissing(all, cut("Looking.", "Done: [REDACTED] is set."))).toEqual([user, token("Looking.\n\nNow  the fix.\n\nDone: [REDACTED] is set.")]);
    const other: ChatLine[] = [{ kind: "user", text: "else" }];
    expect(withMissing(other, cut("Hi."))).toBe(other);
    expect(withMissing([], cut("Hi."))).toEqual([]);
    const once = withMissing([user], cut("A.", "B."));
    expect(withMissing(once, cut("A.", "B."))).toBe(once);
  });
});
