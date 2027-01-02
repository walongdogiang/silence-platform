import { describe, expect, it } from "vitest";
import { errorCopy, errorDetail, errorReason, ofSettings, resetTime } from "./errorCopy";
import { translator } from "./i18n";
import type { ErrorInfo } from "./types";

const enT = translator("en");
const AIS = [["claude", "Claude"], ["codex", "Codex"], ["agy", "Antigravity"]] as const;

describe("errorCopy", () => {
  it("an AI out of quota (TS core, T-103.7): its name and reset, no retry", () => {
    const c = errorCopy({ code: "quota_exhausted", retryable: false, detail: "You've hit your usage limit · resets 3pm", cli: "codex" }, enT);
    expect(c.title).toBe("Codex usage limit reached");
    expect(c.body).toBe("Codex has no usage left. It resets 3pm.");
    expect(c.canRetry).toBe(false);
    expect(errorCopy({ code: "quota_exhausted", retryable: true, detail: "RESOURCE_EXHAUSTED" }, enT)).toMatchObject({ title: "This AI usage limit reached", canRetry: false });
  });

  it("rate_limited / overloaded: the AI's name, wait a minute, retry (T-253)", () => {
    for (const [cli, name] of AIS) {
      expect(errorCopy({ code: "rate_limited", retryable: true, detail: "rate limited", cli }, enT)).toEqual({
        title: `${name} is getting too many requests`,
        body: `${name} limits how many requests it takes in a short time.`,
        hint: "Wait a minute, then retry.",
        canRetry: true,
      });
      expect(errorCopy({ code: "overloaded", retryable: true, detail: "busy", cli }, enT)).toMatchObject({ title: `${name} is overloaded`, hint: "Wait a minute, then retry.", canRetry: true });
    }
  });

  it("network: the AI's name, check the connection, retry (T-305)", () => {
    for (const [cli, name] of AIS) {
      expect(errorCopy({ code: "network", retryable: true, detail: "ECONNRESET", cli }, enT)).toEqual({
        title: `No connection to ${name}`,
        body: `5ilence could not reach ${name}. Your internet connection may be down.`,
        hint: "Check your connection, then retry.",
        canRetry: true,
      });
    }
  });

  it("api_error: Claude's own reason without its prefix, retry (T-307)", () => {
    const card = (said: string) => errorCopy({ code: "api_error", retryable: true, detail: `Claude returned an error: ${said}`, cli: "claude" }, enT);
    expect(card("API Error: 400 messages: something is wrong")).toMatchObject({ title: "Claude returned an error", body: "messages: something is wrong", canRetry: true });
    expect(card("Prompt is too long · the request is ~250000 tokens").body).toBe("Prompt is too long · the request is ~250000 tokens");
    // Raw JSON is for "Technical details" only; so is nothing at all.
    for (const said of ['API Error: 400 {"type":"error"}', "API Error: 400", ""]) expect(card(said).body).toBe("Claude did not accept the request.");
    expect(errorCopy({ code: "api_error", retryable: true, detail: "Claude returned an error", cli: "claude" }, enT).body).toBe("Claude did not accept the request.");
  });

  it("rate_limited / overloaded in a turn that ran out of quota (the core turns retryable off): the quota card, no retry", () => {
    for (const code of ["rate_limited", "overloaded", "api_error"]) {
      expect(errorCopy({ code, retryable: false, detail: "rate limited", cli: "claude" }, enT)).toMatchObject({ title: "Claude usage limit reached", canRetry: false });
    }
  });

  it("auth_required: signed out, where to sign in, Retry although the core says not retryable (T-253)", () => {
    for (const [cli, name] of AIS) {
      const c = errorCopy({ code: "auth_required", retryable: false, detail: `${name} login required`, cli }, enT);
      expect(c).toMatchObject({ title: `${name} is not signed in`, canRetry: true });
      expect(c.hint).toContain("Settings → Accounts");
    }
    // An AI the user added keeps its own login.
    expect(errorCopy({ code: "auth_required", retryable: false, detail: "x", cli: "mine" }, enT).hint).toContain("in a terminal");
    // A chat saved before the core sent the AI's name.
    expect(errorCopy({ code: "auth_required", retryable: false, detail: "x" }, enT)).toMatchObject({ title: "This AI is not signed in", canRetry: true });
  });

  it("auth_required on another login than the subscription is not called signed out", () => {
    // The adapter's message (`packages/core/src/backends/claude/index.ts::onInit`).
    const c = errorCopy({ code: "auth_required", retryable: false, detail: 'Claude is using credential source "apiKeyHelper", not the subscription login', cli: "claude" }, enT);
    expect(c.title).toBe("Claude is not using your subscription");
    expect(c.body).toContain("apiKeyHelper");
    // What the phone and the card ask before they send the user to Settings (T-437.2).
    const inSettings = (cli: string, detail: string) => ofSettings({ code: "auth_required", retryable: false, detail, cli });
    expect([inSettings("claude", "x"), inSettings("claude", 'credential source "apiKeyHelper"'), inSettings("mine", "x")]).toEqual([true, false, false]);
    expect(c.canRetry).toBe(true);
    expect(errorCopy({ code: "auth_required", retryable: false, detail: 'Claude is using credential source "", not the subscription login', cli: "claude" }, enT).body).toContain("another source");
  });

  it("auth_required on an agy account picked in Settings points there, not to the terminal", () => {
    // The adapter's message (`packages/core/src/backends/agy/account.ts::agyLoginHint`).
    const c = errorCopy({ code: "auth_required", retryable: false, detail: "this agy account is signed out: add it again in Settings → Accounts, or use another one", cli: "agy" }, enT);
    expect(c.title).toBe("Antigravity is not signed in");
    expect(c.hint).toContain("Settings → Accounts");
    expect(c.hint).not.toContain("agy login");
  });

  it("verify_required: names the account; one added in Settings is signed in to again there (T-417, T-421)", () => {
    const of = (account?: ErrorInfo["account"]) => errorCopy({ code: "verify_required", retryable: false, detail: "Verification required", cli: "agy", ...(account ? { account } : {}) }, enT);
    expect(of({ email: "a@x.invalid" })).toMatchObject({ title: "Verify your Antigravity account", canRetry: true });
    expect(of({ email: "a@x.invalid" }).body).toContain("a@x.invalid");
    expect(of({ email: "a@x.invalid" }).hint).not.toContain("sign in");
    expect(of({ email: "a@x.invalid", saved: true }).hint).toContain("sign in with a@x.invalid");
    expect(of().body).toContain("the account it uses");
  });

  it("backend_not_found: install or switch AI (T-253)", () => {
    for (const [cli, name] of AIS) {
      const c = errorCopy({ code: "backend_not_found", retryable: false, detail: "not found", cli }, enT);
      expect(c).toMatchObject({ title: `${name} is not installed`, canRetry: true });
      expect(c.body).toContain(name);
      expect(c.hint).toMatch(/Install it.*switch to another AI/);
    }
  });

  it("reads the reset time out of the CLI's words", () => {
    expect(resetTime("You've hit your 5-hour limit · resets 12pm (Asia/Bangkok)")).toBe("12pm (Asia/Bangkok)");
  });

  it("thiếu info hoặc mã lạ → tiêu đề chung, nêu lý do thật; lỗi phía Studio vẫn thử lại được", () => {
    const c = errorCopy(undefined, enT, "Error: unknown session abc\n  at foo");
    expect(c.title).toBe("This turn could not run");
    expect(c.body).toBe("unknown session abc");
    expect(c.canRetry).toBe(true);
    expect(errorCopy(undefined, enT).body).toBe("Something went wrong while handling the request.");
    const odd = errorCopy({ code: "WHATEVER", retryable: false, detail: "model not found: x" }, enT);
    expect(odd.title).toBe("This turn could not run");
    expect(odd.body).toBe("model not found: x");
    expect(odd.canRetry).toBe(false);
  });

  it("lý do quá dài được cắt gọn", () => {
    expect(errorReason(undefined, "x".repeat(500)).length).toBe(220);
  });

  it("chi tiết kỹ thuật gồm mã + detail, không JSON", () => {
    expect(errorDetail({ code: "backend_crashed", retryable: true, detail: "codex app-server exited" }, "x")).toBe("backend_crashed\ncodex app-server exited");
    expect(errorDetail({ code: "internal", retryable: false, detail: "" }, "x")).toBe("internal");
    expect(errorDetail(undefined, "Sidecar: boom")).toBe("Sidecar: boom");
  });
});
