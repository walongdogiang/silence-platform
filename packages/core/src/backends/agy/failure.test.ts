import { describe, expect, it } from "vitest";
import { toAgyHistory } from "./history.js";
import { failureOf, shownLength, splitFailure } from "./failure.js";

// Words of the real agy 1.6.0 (2026-12-25).
const LIMIT = 'generating and executing: Error 429, Message: You have exhausted your capacity on this model. Your quota will reset after 2h10m0s., Status: RESOURCE_EXHAUSTED, Details: [map[domain:cloudcode-pa.googleapis.com]]';

/** The account's own limit (agy 1.6.0, 2026-12-26): no `agent executor error`, the whole answer of a turn that ends like any other. */
const ACCOUNT = "⚠ Individual quota reached. Please upgrade your subscription to increase your limits. Resets in 139h54m23s.";
const HOUR = 3_600_000;

describe("failureOf", () => {
  it("tells a limit, a sign-in, an outage and a refused request apart", () => {
    const of = (s: string) => [failureOf(s).code, failureOf(s).outage];
    expect(of(LIMIT)).toEqual(["quota_exhausted", undefined]);
    expect(of('Run: attempt 6 failed (request failed: Post "https://daily-cloudcode-pa.googleapis.com/v1internal:streamGenerateContent?alt=sse": proxyconnect tcp: dial tcp 127.0.0.1:47616: connectex: No connection could be made), retrying in 26s')).toEqual(["network", "network"]);
    expect(of('Post "https://daily-cloudcode-pa.googleapis.com/x": EOF')).toEqual(["network", "network"]);
    for (const go of ["http2: client connection lost", "context deadline exceeded", "http2: server sent GOAWAY and closed the connection"]) expect(of(go), go).toEqual(["network", "network"]);
    expect(of('Thinking level "low" is not available without an active model')).toEqual(["network", "network"]);
    expect(of("transport error (Unavailable, HTTP 503): No capacity available for model gemini-helium-high on the server: UNAVAILABLE (code 503)")).toEqual(["overloaded", "overloaded"]);
    expect(of("generating and executing: Error 401, Message: Request had invalid authentication credentials., Status: UNAUTHENTICATED, Details: []")).toEqual(["auth_required", undefined]);
    expect(of("Authentication required")).toEqual(["auth_required", undefined]);
    expect(of("generating and executing: Error 400, Message: something is wrong, Status: INVALID_ARGUMENT, Details: []")).toEqual(["api_error", undefined]);
  });
});

describe("when a limit resets", () => {
  it("is read from agy's words, and left out when they do not say", () => {
    expect(failureOf(ACCOUNT, 1000)).toMatchObject({ code: "quota_exhausted", resetsAt: 1000 + 139 * HOUR + 54 * 60_000 + 23_000 });
    expect(failureOf(LIMIT, 0)).toMatchObject({ code: "quota_exhausted", resetsAt: 2 * HOUR + 10 * 60_000 });
    expect(failureOf("Individual quota reached. Resets in 45s.", 0).resetsAt).toBe(45_000);
    for (const words of ["Individual quota reached.", "Individual quota reached. Resets in a while.", "Error 429"]) expect(failureOf(words, 0), words).not.toHaveProperty("resetsAt");
  });
});

describe("splitFailure", () => {
  it("takes agy's own report off the end of an answer, and nothing else", () => {
    expect(splitFailure(`I read it.\n\n⚠ agent executor error: ${LIMIT}\n`)).toMatchObject({ text: "I read it.\n", failure: { code: "quota_exhausted" } });
    expect(splitFailure("The log says `⚠ agent executor error: Error 429`, which I fixed.")).toEqual({ text: "The log says `⚠ agent executor error: Error 429`, which I fixed." });
  });

  it("takes the account's limit for a report too, only as the last line", () => {
    expect(splitFailure(ACCOUNT)).toMatchObject({ text: "", failure: { code: "quota_exhausted", message: ACCOUNT.slice(2) } });
    expect(splitFailure(`I read it.\n\n${ACCOUNT}\n`)).toMatchObject({ text: "I read it.\n", failure: { code: "quota_exhausted" } });
    for (const answer of [`agy said "${ACCOUNT}"`, `${ACCOUNT}\nThat is what agy says without quota.`]) expect(splitFailure(answer), answer).toEqual({ text: answer });
  });
});

describe("shownLength", () => {
  it("holds the account's limit back at every point of its way in", () => {
    const before = "I read it.\n";
    for (let n = 1; n <= ACCOUNT.length; n++) expect(shownLength(before + ACCOUNT.slice(0, n)), ACCOUNT.slice(0, n)).toBeLessThanOrEqual(before.length);
    expect(shownLength(`${before}${ACCOUNT}\n`)).toBeLessThanOrEqual(before.length);
  });

  it("shows a line that turns out to be something else", () => {
    for (const answer of ["⚠ Individual quotas differ", "⚠ agent beware", `${ACCOUNT}\nThat is what agy says.`]) expect(shownLength(answer), answer).toBe(answer.length);
  });
});

describe("the account has to be verified (T-417)", () => {
  const LINK = "https://accounts.example/verify?t=SECRET";
  // In agy.exe 1.6.7 and its log; the last one with the words of the log around it.
  const DEMANDS = [
    "Verification required",
    `Verification required. Please complete verification in your browser to continue.\n${LINK}`,
    `⚠ Please verify your account in your browser to continue:\n${LINK}\n`,
    `Eligibility check failed: Verify your account to continue. ${LINK}`,
    "Account verification is required for your personal Antigravity plan. Verify your account to continue.\n\nAlternatively, select another available plan, or try signing in with a different personal Google account.",
  ];

  it("is read from an answer that is nothing else, without the link", () => {
    for (const answer of DEMANDS) {
      const { text, failure } = splitFailure(answer);
      expect([text, failure?.code], answer).toEqual(["", "verify_required"]);
      expect(failure!.message).not.toMatch(/https|SECRET/);
      for (let n = 1; n <= answer.length; n++) expect(shownLength(answer.slice(0, n)), answer.slice(0, n)).toBe(0);
    }
    expect(splitFailure(`I read it.\n⚠ ${DEMANDS[1]}`)).toMatchObject({ text: "I read it.", failure: { code: "verify_required" } });
    expect(failureOf("Error 403, Status: PERMISSION_DENIED, Details: [map[domain:cloudcode-pa.googleapis.com reason:VALIDATION_REQUIRED]]").code).toBe("verify_required");
    expect(failureOf(`exited with code 1: ${DEMANDS[2]}`)).toMatchObject({ code: "verify_required", message: expect.not.stringMatching(/https|SECRET/) });
  });

  it("comes back from agy's own history without the link", () => {
    const [item] = toAgyHistory([{ sessionUpdate: "agent_message_chunk", content: { type: "text", text: DEMANDS[2] } }]);
    expect(item).toMatchObject({ kind: "assistant", text: "⚠ Please verify your account in your browser to continue:" });
  });

  it("is not read from an error about something else that has to be verified", () => {
    for (const words of ["Error 400: Verification is required to use this API endpoint", "Error 400, Details: [map[domain:maps.googleapis.com reason:VALIDATION_REQUIRED]]", "Verification required for this phone number", "Eligibility check failed: service error"]) expect(failureOf(words).code, words).toBe("api_error");
  });

  it("is not read from an answer about it, or from a check that failed for a while", () => {
    for (const answer of ["Verification required: run `pnpm test` before you merge.\nDone.", "Google says: Verification required", "https://github.com/a/b/pull/1", "Please https://github.com/a/b/pull/1", "Account verification is required for withdrawals above $100.\nSee limits.ts:42.", "Verification required.\n\nRun the tests before you merge.", "I changed it.\n⚠ Account verification is required for admin routes now.", `Verification required\n${"It is a long text. ".repeat(40)}`, "Eligibility check failed: service unavailable", "Please check the file."]) {
      expect(splitFailure(answer), answer).toEqual({ text: answer });
      expect(shownLength(`${answer}\n`), answer).toBe(answer.length + 1);
    }
  });
});
