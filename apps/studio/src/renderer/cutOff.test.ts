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

  it("goes on with an answer that was cut behind a secret, which the core has masked", () => {
    const answer = "Put [REDACTED] in .env, then run pnpm dev.";
    for (const shown of ["Put password=hunter22 in .env, then ru", "Put password=hunter22 in", "Put password=hun", "Put"]) {
      const lines = withMissing([user, token(shown)], cut(answer));
      expect(lines).toEqual([user, token(answer)]);
      expect(withMissing(lines, cut(answer))).toBe(lines);
    }
    expect(withMissing([user, token("First. Put password=hunter22 in .e")], cut("First.", answer))).toEqual([user, token(`First. ${answer}`)]);
    // Another sentence that begins like it stays.
    expect(withMissing([user, token("Put it there.")], cut("Put it there.", answer))).toEqual([user, token(`Put it there.\n\n${answer}`)]);
  });

  it("adds an answer that is all secret once, and not below the secret itself", () => {
    const once = withMissing([user, token("Here it is.")], cut("Here it is.", "[REDACTED]"));
    expect(once).toEqual([user, token("Here it is.\n\n[REDACTED]")]);
    expect(withMissing(once, cut("Here it is.", "[REDACTED]"))).toBe(once);
    const key = [user, token("sk-ant-api03-abcdefgh12345678")];
    expect(withMissing(key, cut("[REDACTED]"))).toBe(key);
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
