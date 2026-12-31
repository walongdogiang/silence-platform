// Notices from the core as Studio starts it (T-280.10): what the last core left behind, and who may have them.
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RpcClient } from "../api/jsonrpc.js";
import { REMOTE_ALLOW } from "../api/remote.js";
import { memoryPair } from "../api/transport.js";
import { type Core, createCoreWithSessions } from "../core.js";
import { done, fakeClaude, fakeSandbox, IDLE_CLAUDE, order, over, repoWith } from "../jobs/jobs.testkit.js";
import type { JobsOptions } from "../jobs/runner.js";
import { browser } from "./push.testkit.js";
import { newKeys } from "./webPush.js";

const cores: Core[] = [];
afterEach(async () => {
  for (const c of cores.splice(0)) {
    c.push.stop();
    await c.remote.stop();
  }
});
const PHONE = browser();

function start(o: { enabled?: boolean; job?: Record<string, unknown>; waiting?: object; phone?: boolean; sandbox?: ReturnType<typeof fakeSandbox>; jobs?: Partial<Pick<JobsOptions, "tools" | "port" | "queryFn">>; chat?: (dataDir: string) => void } = {}) {
  const dataDir = mkdtempSync(path.join(os.tmpdir(), "push-core-"));
  writeFileSync(path.join(dataDir, "remote.json"), JSON.stringify({ enabled: o.enabled !== false, keyHash: "a".repeat(64) }));
  writeFileSync(path.join(dataDir, "push.json"), JSON.stringify({ keys: newKeys(), ...(o.phone === false ? {} : { phone: PHONE.phone }), ...(o.waiting ? { waiting: o.waiting } : {}) }));
  if (o.job) {
    mkdirSync(path.join(dataDir, "jobs", "j1"), { recursive: true });
    writeFileSync(path.join(dataDir, "jobs", "j1", "job.json"), JSON.stringify({ v: 1, id: "j1", state: "running", created_at: "2026-12-23T08:00:00.000Z", criteria: [], ...o.job }));
  }
  o.chat?.(dataDir);
  const sent: string[] = [];
  const f = o.sandbox;
  const core = createCoreWithSessions({ host: "test", dataDir, home: path.join(dataDir, "home"), remote: { port: 0 }, tellPhoneMs: 20, sendPush: async (_k, _p, what) => (sent.push(what), { ok: true }), ...(f ? { jobs: { port: 0, sandbox: { command: f.command, root: f.root, gitDir: f.gitDir, userDir: path.join(f.base, "user") }, ...o.jobs } } : {}) });
  cores.push(core);
  const client = (origin: "local" | "remote") => {
    const [a, b] = memoryPair();
    core.server.attach(b, origin === "remote" ? { origin, allow: REMOTE_ALLOW } : {});
    return new RpcClient(a);
  };
  /** After everything the start does. */
  const settled = async () => {
    await core.remote.start();
    await new Promise((r) => setTimeout(r, 50));
    await core.push.summary();
    return sent;
  };
  return { core, sent, client, settled, dataDir };
}

describe("notices of the core", () => {
  it("tells of a job the last core died with", async () => {
    const w = start({ job: {} });
    await vi.waitFor(() => expect(w.sent).toEqual(["fail"]));
    expect(await w.settled()).toEqual(["fail"]);
  });

  it("of one that cannot go on by itself in the very first moment, and not of one that does (T-280.4)", async () => {
    const w = start({ job: { root: "C:\\not\\there", goal: "g" }, sandbox: fakeSandbox() });
    await w.core.jobs.recover(); // Studio's core does this right away: whether the phone may be told is not known yet
    await vi.waitFor(() => expect(w.sent).toEqual(["need"]));
    expect(await start({ job: { goal: "g" }, sandbox: fakeSandbox() }).settled()).toEqual([]);
  });

  it("tells of one that is done, from the order to the notice (T-358)", { timeout: 120_000 }, async () => {
    const f = fakeSandbox();
    const claude = path.join(f.base, "claude.exe");
    writeFileSync(claude, "x");
    writeFileSync(path.join(f.root, "claude.mjs"), IDLE_CLAUDE);
    const { queryFn } = fakeClaude([(t) => (t.write("a.txt", "two\n"), done())]);
    const w = start({ sandbox: f, jobs: { tools: { claude, codex: null, agy: null, pnpm: null }, queryFn } });
    await w.core.remote.start();
    const { id } = await w.core.jobs.start(order(repoWith({ "a.txt": "one\n" })));
    expect(w.sent, "it still runs").toEqual([]);
    expect(await over(w.core.jobs, id)).toMatchObject({ state: "done" });
    await vi.waitFor(() => expect(w.sent).toEqual(["done"]), { timeout: 10_000 });
  });

  it("says nothing of one that ended because the user closed Studio, or while phone access is off", async () => {
    expect(await start({ job: { closed: true } }).settled()).toEqual([]);
    expect(await start({ job: {}, enabled: false }).settled()).toEqual([]);
    expect(await start().settled()).toEqual([]);
  });

  it("tells of a chat the last core left in the middle of a turn, once, and not when the user has gone on (T-359)", async () => {
    const chat = (dataDir: string, more: object[] = []) => {
      const at = new Date().toISOString();
      mkdirSync(path.join(dataDir, "sessions", "c1"), { recursive: true });
      mkdirSync(path.join(dataDir, "chats", "c1"), { recursive: true });
      const lines = (xs: object[]) => xs.map((x, i) => JSON.stringify({ v: 1, seq: i + 1, ts: at, ...x })).join("\n") + "\n";
      writeFileSync(path.join(dataDir, "sessions", "c1", "events.jsonl"), lines([{ body: { type: "session.start", cwd: dataDir, backend: "claude", mode: "agent" } }]));
      writeFileSync(path.join(dataDir, "chats", "c1", "chat.jsonl"), lines([{ type: "chat.start", cwd: dataDir, backend: "claude", mode: "agent" }, { type: "user", turn: 1, text: "go" }, ...more]));
    };
    const w = start({ chat });
    await vi.waitFor(() => expect(w.sent).toEqual(["halt"]));
    await vi.waitFor(() => expect(JSON.parse(readFileSync(path.join(w.dataDir, "cut-off.json"), "utf8"))).toEqual({ c1: 1 })); // written once it was sent
    expect(await w.client("local").call("session.cut_off")).toMatchObject({ chats: [{ session_id: "c1", text: "go" }] });
    await expect(w.client("remote").call("session.cut_off")).rejects.toMatchObject({ code: -32011 });
    expect(await w.client("remote").call("session.list", { external: false })).toMatchObject({ sessions: [{ session_id: "c1", ended: { outcome: "stopped", cut: true } }] });
    expect(await start({ chat: (d) => chat(d, [{ type: "turn_end", turn: 1, stop: "completed" }]) }).settled()).toEqual([]);
  });

  it("sends what the last core could not", async () => {
    expect(await start({ waiting: { what: "done", at: Date.now() - 60_000 } }).settled()).toEqual(["done"]);
    expect(await start({ waiting: { what: "done", at: Date.now() - 13 * 60 * 60_000 } }).settled(), "too old").toEqual([]);
  });

  it("lets the phone turn them on and test them, and disconnecting the phone turns them off", async () => {
    const w = start({ phone: false });
    await w.settled();
    const [phone, studio] = [w.client("remote"), w.client("local")];
    const { endpoint } = PHONE.subscription;
    expect(await phone.call("push.status", { endpoint })).toMatchObject({ phone: "none", key: expect.stringMatching(/^[\w-]{87}$/) as string });
    await expect(phone.call("push.subscribe", { subscription: { ...PHONE.subscription, endpoint: "https://evil.example/x" } })).rejects.toThrow("evil.example");
    await phone.call("push.subscribe", { subscription: PHONE.subscription });
    expect(await phone.call("push.test", { endpoint })).toEqual({ ok: true });
    expect(w.sent).toEqual(["test"]);
    expect(await studio.call("remote.status")).toMatchObject({ enabled: true, push: { on: true } });
    await expect(phone.call("remote.status")).rejects.toMatchObject({ code: -32011 });
    expect(await studio.call("remote.set", { unpair: true })).toMatchObject({ push: { on: false } });
    expect(readFileSync(path.join(w.dataDir, "push.json"), "utf8")).not.toContain(endpoint);
    await phone.call("push.subscribe", { subscription: PHONE.subscription });
    await phone.call("push.unsubscribe", { endpoint });
    expect(await studio.call("remote.status")).toMatchObject({ push: { on: false } });
  });
});
