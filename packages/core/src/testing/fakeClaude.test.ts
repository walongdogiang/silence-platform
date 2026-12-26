// The scripted Claude used by Studio e2e tests (T-151), driven through the real session manager.
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { RpcClient } from "../api/jsonrpc.js";
import { memoryPair } from "../api/transport.js";
import { createCoreWithSessions } from "../core.js";
import type { ClientEvent } from "../sessions/manager.js";
import { fakeAiSessions } from "./fakeClaude.js";

const tmp = (p: string) => mkdtempSync(path.join(os.tmpdir(), p));

async function setup(workspace = tmp("fake-ws-")) {
  const core = createCoreWithSessions({
    host: "test",
    dataDir: tmp("fake-data-"),
    home: tmp("fake-home-"),
    sessions: { ...fakeAiSessions(), snapshot: async () => null },
  });
  const [a, b] = memoryPair();
  core.server.attach(a);
  const client = new RpcClient(b);
  const events: ClientEvent[] = [];
  // `next` only sees events after the last one it returned, so an old "done" never answers a new wait.
  let seen = 0;
  let waiter: { pred: (e: ClientEvent) => boolean; resolve: (e: ClientEvent) => void } | null = null;
  client.onNotification((method, params) => {
    if (method !== "session.event") return;
    const ev = (params as { event: ClientEvent }).event;
    events.push(ev);
    if (waiter?.pred(ev)) {
      seen = events.length;
      const w = waiter;
      waiter = null;
      w.resolve(ev);
    }
  });
  const next = (pred: (e: ClientEvent) => boolean) =>
    new Promise<ClientEvent>((resolve) => {
      const i = events.findIndex((e, k) => k >= seen && pred(e));
      if (i >= 0) {
        seen = i + 1;
        resolve(events[i]!);
      } else waiter = { pred, resolve };
    });
  const { session_id: sid } = await client.call<{ session_id: string }>("session.create", { workspace });
  const say = (text: string) => client.call("session.prompt", { session_id: sid, text });
  const tokens = () => events.filter((e) => e.type === "token").map((e) => (e as { text: string }).text).join("");
  return { client, sid, say, next, events, tokens };
}

describe("fake Claude for Studio e2e", () => {
  it("dev-server: three commands in the background, two end by themselves, one when it is stopped (T-351.3)", async () => {
    const { client, sid, say, next, events } = await setup();
    const told = () => events.flatMap((e) => (e.type === "background" ? [e.background] : []));
    await say("dev-server");
    await next((e) => e.type === "done");
    await vi.waitFor(() => expect(told().at(-1)).toMatchObject({ finished: 1, failed: 1, running: [{ id: "bg-1", command: "echo server" }] }), 5000);
    expect(Math.max(...told().map((b) => b.running.length))).toBe(3);
    expect(await client.call("session.stop_background", { session_id: sid, id: "bg-1" })).toEqual({ ok: true });
    await vi.waitFor(() => expect(told().at(-1)).toEqual({ running: [], finished: 1, failed: 1, stopped: 1 }), 5000);
    await say("hello");
    await next((e) => e.type === "done");
  });

  it("an Auto chat in a git repo moves to its own worktree first, then asks there (T-228)", async () => {
    const repo = tmp("fake-repo-");
    writeFileSync(`${repo}/README.md`, "# e2e\n");
    const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: repo, stdio: "ignore" });
    git("init", "-q", "-b", "main");
    git("add", ".");
    git("commit", "-q", "-m", "init");
    const t = await setup(repo);
    await t.say("ask");
    const split = await t.next((e) => e.type === "worktree_split");
    const perm = await t.next((e) => e.type === "permission");
    if (perm.type !== "permission") throw new Error("unreachable");
    expect(JSON.stringify(perm.input)).toContain("npm install left-pad");
    await t.client.call("session.permission", { session_id: t.sid, request_id: perm.request_id, decision: "allow_once" });
    expect(await t.next((e) => e.type === "done")).toEqual({ type: "done", stop: "completed" });
    expect(t.tokens()).toContain("Moving to its own worktree first.");
    expect(t.tokens()).toContain("Fake reply: installed.");
    expect(split).toMatchObject({ worktree: { reason: "write" } });
  });

  it("edit-files asks for an existing file, then for a new one; each card names its file (T-219)", async () => {
    const ws = tmp("fake-ws-");
    writeFileSync(path.join(ws, "README.md"), "# e2e\n");
    const t = await setup(ws);
    await t.client.call("session.set_permission", { session_id: t.sid, permission: "manual" });
    await t.say("edit-files");
    for (const [file, before, decision] of [["README.md", "# e2e\n", "allow_once"], ["new-note.md", "", "deny"]] as const) {
      const perm = await t.next((e) => e.type === "permission");
      if (perm.type !== "permission") throw new Error("unreachable");
      expect(perm).toMatchObject({ preview: { path: file, before }, edit_path: file, risk: { deny_rule: `Edit(./${file})` } });
      await t.client.call("session.permission", { session_id: t.sid, request_id: perm.request_id, decision });
    }
    expect(await t.next((e) => e.type === "done")).toEqual({ type: "done", stop: "completed" });
    expect(t.tokens()).toContain("Fake reply: README.md edited, new-note.md not created.");
  });

  it("edit-blind asks without a preview and without an exact-file rule; the card still names its file (T-276)", async () => {
    const t = await setup();
    await t.client.call("session.set_permission", { session_id: t.sid, permission: "manual" });
    await t.say("edit-blind");
    const perm = await t.next((e) => e.type === "permission");
    if (perm.type !== "permission") throw new Error("unreachable");
    expect(perm.edit_path).toBe("app/[id]/page.tsx");
    expect(perm.preview).toBeUndefined();
    expect(perm.risk).not.toHaveProperty("deny_rule");
    await t.client.call("session.permission", { session_id: t.sid, request_id: perm.request_id, decision: "deny" });
    expect(await t.next((e) => e.type === "done")).toEqual({ type: "done", stop: "completed" });
    expect(t.tokens()).toContain("Fake reply: page not edited.");
  });

  it("replies, stops a slow command on Stop, and the next turn still works", async () => {
    const t = await setup();
    await t.say("hello");
    expect(await t.next((e) => e.type === "done")).toEqual({ type: "done", stop: "completed" });
    expect(t.tokens()).toContain("Fake reply: hello");

    await t.say("slow");
    await t.next((e) => e.type === "tool_start");
    await t.client.call("session.abort", { session_id: t.sid });
    expect(await t.next((e) => e.type === "done")).toEqual({ type: "done", stop: "interrupted" });

    await t.say("again");
    expect(await t.next((e) => e.type === "done")).toEqual({ type: "done", stop: "completed" });
    expect(t.tokens()).toContain("Fake reply: again");
  });

  it("a tool call that reaches the hook after Stop ends the turn; nothing more is said (T-112)", async () => {
    const t = await setup();
    await t.say("race");
    await t.next((e) => e.type === "tool_start");
    await t.client.call("session.abort", { session_id: t.sid });
    expect(await t.next((e) => e.type === "done")).toEqual({ type: "done", stop: "interrupted" });
    expect(t.tokens()).not.toContain("the command was blocked");

    await t.say("again");
    expect(await t.next((e) => e.type === "done")).toEqual({ type: "done", stop: "completed" });
    expect(t.tokens()).toContain("Fake reply: again");
  });

  // Relies on the default policy asking before `npm install` in Auto mode: if that rule changes,
  // this test and apps/studio/e2e/approval.spec.ts need another command that asks.
  it("asks before npm install; deny and allow end the turn with matching replies", async () => {
    const t = await setup();
    await t.say("ask");
    const p1 = await t.next((e) => e.type === "permission");
    await t.client.call("session.permission", { session_id: t.sid, request_id: (p1 as { request_id: string }).request_id, allow: false });
    expect(await t.next((e) => e.type === "done")).toEqual({ type: "done", stop: "completed" });
    expect(t.tokens()).toContain("Fake reply: not installed.");

    await t.say("ask");
    const p2 = await t.next((e) => e.type === "permission");
    await t.client.call("session.permission", { session_id: t.sid, request_id: (p2 as { request_id: string }).request_id, allow: true });
    expect(await t.next((e) => e.type === "done")).toEqual({ type: "done", stop: "completed" });
    expect(t.tokens()).toContain("Fake reply: installed.");
  });

  it("locked-file: the permission rules file is refused outright and the client is told which file (T-218)", async () => {
    const t = await setup();
    await t.say("locked-file");
    expect(await t.next((e) => e.type === "done")).toEqual({ type: "done", stop: "completed" });
    expect(t.events.some((e) => e.type === "permission")).toBe(false);
    expect(t.events.find((e) => e.type === "file_blocked")).toMatchObject({ by: "policy", path: expect.stringMatching(/[\\/]\.claude[\\/]settings\.local\.json$/) });
    expect(t.tokens()).toContain("Fake reply: I may not edit that file.");
  });

  it("question: the recommended option is marked, nothing chosen for the user, the answer reaches the fake (T-171)", async () => {
    const t = await setup();
    await t.say("question");
    const q = (await t.next((e) => e.type === "question")) as Extract<ClientEvent, { type: "question" }>;
    expect(q.questions[0]!.options).toEqual([{ label: "Red", description: "" }, { label: "Blue", description: "cool", recommended: true }]);
    await t.client.call("session.answer", { session_id: t.sid, request_id: q.request_id, answers: { "Which color?": "Red" } });
    expect(await t.next((e) => e.type === "done")).toEqual({ type: "done", stop: "completed" });
    expect(t.tokens()).toContain("Fake reply: you picked Red.");
  });

  it("cli-crash: the CLI dies while the card waits; the turn ends as an error and a late answer is refused (T-107)", async () => {
    const t = await setup();
    await t.say("cli-crash");
    const p = await t.next((e) => e.type === "permission");
    expect(await t.next((e) => e.type === "done")).toEqual({ type: "done", stop: "error" });
    await expect(t.client.call("session.permission", { session_id: t.sid, request_id: (p as { request_id: string }).request_id, decision: "allow_once" })).resolves.toEqual({ ok: false });
  });
});
