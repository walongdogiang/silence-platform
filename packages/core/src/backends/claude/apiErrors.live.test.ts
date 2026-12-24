// How the real Claude Code says that its API is not to be had (T-280.11). None of it is documented, and away jobs wait or
// end by it, and chats show their error card by it (`outageOf`, T-305): run this after an update of the Agent SDK. A server on this PC stands in for the API, the key is a
// dummy and the settings folder a new one, so neither the user's sign-in nor their plan is touched.
//   SILENCE_LIVE_API_ERRORS=1 pnpm exec vitest run apiErrors.live       (packages/core, ~4 minutes: Claude tries for 3)
import { query as sdkQuery } from "@anthropic-ai/claude-agent-sdk";
import { mkdirSync, mkdtempSync } from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { CLAUDE_HOSTS } from "../../jobs/claude.js";
import { startProxy } from "../../jobs/proxy.js";
import type { BackendEvent } from "../types.js";
import { ClaudeBackend, type QueryFn } from "./index.js";

type Api = (req: http.IncomingMessage, res: http.ServerResponse) => void;

/** One turn against this environment: how it ended. */
async function turn(env: Record<string, string>) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "api-errors-"));
  const cwd = path.join(dir, "work");
  mkdirSync(cwd);
  const queryFn: QueryFn = ({ prompt, options }) =>
    (sdkQuery as unknown as QueryFn)({
      prompt,
      options: { ...options, settingSources: [], env: { ...options.env, CLAUDE_CONFIG_DIR: path.join(dir, "config"), ANTHROPIC_API_KEY: "dummy", CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1", ...env } },
    });
  let ended!: (e: Extract<BackendEvent, { type: "turn.end" }>) => void;
  const end = new Promise<Extract<BackendEvent, { type: "turn.end" }>>((r) => (ended = r));
  const errors: string[] = [];
  const said: string[] = [];
  const h = await new ClaudeBackend({ queryFn, requireSubscription: false }).start(
    { sessionId: "s", cwd, mode: "agent", model: "haiku" },
    { decide: async () => ({ action: "deny", reason: "no tools here" }), emit: (e) => {
      if (e.type === "error") errors.push(`${e.code}: ${e.message}`);
      if (e.type === "message") said.push(JSON.stringify(e.content));
      if (e.type === "turn.end") ended(e);
    } },
  );
  await h.send({ text: "Say hello." });
  const e = await end;
  await h.close();
  return { stop: e.stop, outage: e.outage, errors, said };
}

async function against(api: Api, env: Record<string, string> = {}) {
  const server = http.createServer((q, res) => (q.url?.startsWith("/v1/messages") ? api(q, res) : void res.writeHead(404).end("{}")));
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  try {
    return await turn({ ANTHROPIC_BASE_URL: `http://127.0.0.1:${(server.address() as net.AddressInfo).port}`, ...env });
  } finally {
    server.closeAllConnections();
    server.close();
  }
}

const fails = (status: number, type: string): Api => (_q, res) => void res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify({ type: "error", error: { type, message: type } }));
/** One error with Claude Code's own line in it, which is not kept as an answer. */
const gaveUp = (outage: "network" | "overloaded") => ({ stop: "error", outage, errors: [expect.stringMatching(new RegExp(`^${outage}: .+: .*\\S`)) as string], said: expect.not.arrayContaining([expect.stringContaining("API Error")]) as string[] });
/** Half an answer. */
const begins = (res: http.ServerResponse) => {
  const send = (event: string, data: object) => res.write(`event: ${event}\ndata: ${JSON.stringify({ type: event, ...data })}\n\n`);
  res.writeHead(200, { "content-type": "text/event-stream" });
  send("message_start", { message: { id: "msg_1", type: "message", role: "assistant", model: "claude-haiku", content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 5, output_tokens: 1 } } });
  send("content_block_start", { index: 0, content_block: { type: "text", text: "" } });
  send("content_block_delta", { index: 0, delta: { type: "text_delta", text: "Half an ans" } });
};

describe.skipIf(!process.env.SILENCE_LIVE_API_ERRORS)("the real Claude Code and an API that is not to be had (live)", { concurrent: true, timeout: 10 * 60_000 }, () => {
  it("the job's proxy gets no connection out: network", async () => {
    const proxy = await startProxy({ hosts: CLAUDE_HOSTS, port: 0, connect: () => net.connect(1, "127.0.0.1") });
    expect(await turn(proxy.env)).toEqual(gaveUp("network"));
    await proxy.close();
  });
  it("cut in the middle of an answer: network", async () => {
    expect(await against((_q, res) => (begins(res), void setTimeout(() => res.destroy(), 200)))).toEqual(gaveUp("network"));
  });
  it("overloaded", async () => {
    expect(await against(fails(529, "overloaded_error"))).toEqual(gaveUp("overloaded"));
  });
  it("no answer at all: overloaded", async () => {
    expect(await against(() => {}, { API_TIMEOUT_MS: "4000" })).toEqual(gaveUp("overloaded"));
  });
  it("a request it does not like is no outage", async () => {
    expect(await against(fails(400, "invalid_request_error"))).toMatchObject({ stop: "completed", errors: [] });
  });
});
