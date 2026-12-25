import { describe, expect, it } from "vitest";
import { failureOf, splitFailure } from "./failure.js";

// Words of the real agy 1.6.0 (2026-12-25).
const LIMIT = 'generating and executing: Error 429, Message: You have exhausted your capacity on this model. Your quota will reset after 2h10m0s., Status: RESOURCE_EXHAUSTED, Details: [map[domain:cloudcode-pa.googleapis.com]]';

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

describe("splitFailure", () => {
  it("takes agy's own report off the end of an answer, and nothing else", () => {
    expect(splitFailure(`I read it.\n\n⚠ agent executor error: ${LIMIT}\n`)).toMatchObject({ text: "I read it.\n", failure: { code: "quota_exhausted" } });
    expect(splitFailure("The log says `⚠ agent executor error: Error 429`, which I fixed.")).toEqual({ text: "The log says `⚠ agent executor error: Error 429`, which I fixed." });
  });
});
