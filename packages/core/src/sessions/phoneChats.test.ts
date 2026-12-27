// Chats made and reopened from the phone (T-327.5): in which mode, in which projects, once, and seen by Studio.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { RpcClient } from "../api/jsonrpc.js";
import { REMOTE_ALLOW } from "../api/remote.js";
import { memoryPair } from "../api/transport.js";
import type { Backend, BackendHooks, StartOptions } from "../backends/types.js";
import { createCoreWithSessions } from "../core.js";
import { inCheckoutOf } from "../phone/settings.js";
import { fakeInfo } from "../testing/fakeInfo.js";

const tmp = (p: string) => mkdtempSync(path.join(os.tmpdir(), p));
const sh = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
const wait = (ms = 20) => new Promise((r) => setTimeout(r, ms));

function repo(name = "shop"): string {
  const root = path.join(tmp("phone-chats-"), name);
  mkdirSync(root);
  sh(root, "init", "-q", "-b", "main");
  sh(root, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "init");
  return root;
}

type Event = { type: string; [k: string]: unknown };
type Fail = { data?: { code?: string } };
const failed = (p: Promise<unknown>) => p.then(() => "ok", (e: Fail & Error) => e.data?.code ?? e.message);
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

/** One run of the core on `dataDir`, with Studio and the phone connected. */
async function run(dataDir: string, o: { slow?: number; fail?: () => Error | null; max?: number; page?: boolean; snapshots?: boolean } = {}) {
  const started: StartOptions[] = [];
  const hooks: BackendHooks[] = [];
  const sent: string[] = [];
  let closed = 0;
  const backend = (id: string): Backend => ({
    info: fakeInfo(id),
    start: async (opts, h) => {
      if (o.slow) await wait(o.slow);
      const e = o.fail?.();
      if (e) throw e;
      started.push(opts);
      hooks.push(h);
      h.emit({ type: "ready", backendSessionId: `${id}-${started.length}`, model: "m", tools: [], backendVersion: "0", auth: { source: "none" } } as never);
      return { send: async (m: unknown) => void sent.push(JSON.stringify(m)), interrupt: async () => {}, close: async () => void closed++ } as never;
    },
  });
  const core = createCoreWithSessions({
    host: "test",
    dataDir,
    home: tmp("phone-chats-home-"),
    sessions: { backends: { claude: backend("claude"), codex: backend("codex") }, listExternal: async () => [], deleteBackend: async () => {}, ...(o.snapshots ? {} : { snapshot: async () => null }), ...(o.max ? { maxConcurrent: o.max } : {}) },
  });
  const connect = (origin: "local" | "remote") => {
    const [a, b] = memoryPair();
    core.server.attach(a, origin === "remote" ? { origin, allow: REMOTE_ALLOW, onClose: (ctx) => core.sessions.detach(ctx) } : {});
    const client = new RpcClient(b);
    const events: Array<{ session_id: string; event: Event }> = [];
    client.onNotification((method, p) => void (method === "session.event" && events.push(p as never)));
    return { call: <T = Record<string, unknown>>(m: string, p?: unknown) => client.call<T>(m, p), events };
  };
  const studio = connect("local");
  const phone = connect("remote");
  if (o.page !== false) await studio.call("job.list");
  const allow = async (folder: string) => {
    await studio.call("phone.set", { allow: folder });
    return (await phone.call<{ projects: Array<{ id: string }> }>("job.projects")).projects.at(-1)!.id;
  };
  const end = async (i = hooks.length - 1) => {
    hooks[i]!.emit({ type: "turn.end", stop: "completed", durationMs: 1 });
    await wait(40);
  };
  const permOf = async (id: string) => (core.sessions as unknown as { sessions: Map<string, { permMode: string; mode: string }> }).sessions.get(id);
  /** Until the chat is being opened. */
  const opening = async (id: string) => {
    while (!(core.sessions as unknown as { turns: Map<string, unknown> }).turns.has(id)) await wait(2);
  };
  return { core, opening, studio, phone, connect, started, hooks, sent, allow, end, permOf, closed: () => closed, stop: () => core.sessions.settle() };
}
type Run = Awaited<ReturnType<typeof run>>;
const logOf = (dataDir: string, id: string) => path.join(dataDir, "sessions", id, "events.jsonl");
const make = (r: Run, project: string, n = 1, text = "Fix the login") => r.phone.call<{ session_id: string; sent: boolean; code?: string }>("session.new", { project, text, request_id: uuid(n) });

/** A chat made in Studio with one finished turn. */
async function studioChat(r: Run, workspace: string, p: Record<string, unknown> = {}) {
  const { session_id } = await r.studio.call<{ session_id: string }>("session.create", { workspace, ...p });
  await r.studio.call("session.prompt", { session_id, text: "first" });
  await r.end();
  return session_id;
}

describe("a new chat from the phone", () => {
  it("runs its first turn in Auto and Agent on Studio's AI, whatever the phone sends or Studio's chats are in", async () => {
    const [data, root, other] = [tmp("d-"), repo(), repo("other")];
    const r = await run(data);
    const project = await r.allow(root);
    await studioChat(r, root, { permission: "bypass" });
    await r.studio.call("session.turn_defaults", { cli: "codex", model: "gpt-x", effort: "high" });
    const res = await r.phone.call<{ session_id: string; sent: boolean }>("session.new", { project, text: "Fix the login", request_id: uuid(1), permission: "bypass", mode: "plan", workspace: other, cli: "claude", session_id: "x" });
    expect(res.sent).toBe(true);
    expect(await r.permOf(res.session_id)).toMatchObject({ permMode: "auto", mode: "agent" });
    expect(r.started.at(-1)).toMatchObject({ model: "gpt-x", effort: "high" });
    expect(path.resolve(r.started.at(-1)!.cwd)).toBe(path.resolve(root));
    expect(r.sent.at(-1)).toContain("Fix the login");
  });

  it("is told to Studio before its message, and to a page that comes later", async () => {
    const [data, root] = [tmp("d-"), repo()];
    const r = await run(data, { page: false });
    const project = await r.allow(root);
    const { session_id } = await make(r, project);
    expect(r.studio.events).toEqual([]);
    await r.studio.call("job.list");
    expect(r.studio.events.map((e) => e.event.type)).toEqual(["chat_opened"]);
    const { session_id: second } = await make(r, project, 2, "Another");
    const mine = r.studio.events.filter((e) => e.session_id === second).map((e) => e.event);
    expect(mine.slice(0, 2).map((e) => e.type)).toEqual(["chat_opened", "user_prompt"]);
    expect(mine[0]).toMatchObject({ workspace: path.resolve(root), title: "Another", cli: "claude", mode: "agent" });
    const { opened } = await r.studio.call<{ opened: Array<{ session_id: string }> }>("session.pending");
    expect(opened.map((x) => x.session_id).sort()).toEqual([session_id, second].sort());
    expect(r.phone.events.some((e) => e.event.type === "chat_opened")).toBe(false);
  });

  it("the same request is the same chat, its message sent once: at the same time, later, and after a restart", async () => {
    const [data, root] = [tmp("d-"), repo()];
    const r = await run(data, { slow: 30 });
    const project = await r.allow(root);
    const [a, b] = await Promise.all([make(r, project), make(r, project)]);
    expect([a.sent, b]).toEqual([true, a]);
    await r.end();
    expect(await make(r, project)).toEqual(a);
    expect([r.started.length, r.sent.length]).toEqual([1, 1]);
    await r.stop();
    const again = await run(data);
    expect(await make(again, project)).toEqual(a);
    expect([again.started.length, again.sent.length]).toEqual([0, 0]);
    await again.studio.call("session.delete", { session_ids: [a.session_id] });
    expect(await failed(make(again, project))).toBe("chat_gone");
  });

  it("a message that waited in line when the core ended goes out with the next try, still in Auto", async () => {
    const [data, root] = [tmp("d-"), repo()];
    const r = await run(data, { max: 1 });
    const project = await r.allow(root);
    await make(r, project, 1);
    const queued = await make(r, project, 2, "Second");
    expect([queued.sent, r.sent.length]).toEqual([true, 1]);
    expect((await make(r, project, 2, "Second")).sent).toBe(true);
    await r.stop();
    const again = await run(data);
    expect(await make(again, project, 2, "Second")).toEqual(queued);
    expect(again.sent.length).toBe(1);
    expect(await again.permOf(queued.session_id)).toMatchObject({ permMode: "auto" });
  });

  it("only in an allowed project, with the switch on, a folder that is there and its config approved", async () => {
    const [data, root, other] = [tmp("d-"), repo(), repo("other")];
    const r = await run(data);
    const project = await r.allow(root);
    expect(await failed(make(r, "nope"))).toBe("not_allowed");
    expect(await failed(make(r, other))).toBe("not_allowed");
    expect(await failed(r.studio.call("session.new", { project, text: "x", request_id: uuid(1) }))).not.toBe("ok");
    expect(await failed(make(r, project, 1, "  "))).not.toBe("ok");
    writeFileSync(path.join(root, ".mcp.json"), JSON.stringify({ mcpServers: { x: { command: "node", args: ["x.js"] } } }));
    expect(await failed(make(r, project))).toBe("config_unapproved");
    rmSync(path.join(root, ".mcp.json"));
    await r.studio.call("phone.set", { chats: false });
    expect(await failed(make(r, project))).toBe("chats_off");
    await r.studio.call("phone.set", { chats: true });
    rmSync(root, { recursive: true, force: true });
    expect(await failed(make(r, project))).toBe("folder_gone");
    expect(r.started).toEqual([]);
  });

  it("a chat of an earlier try stays in its own project: not opened once that one is taken away", async () => {
    const [data, root, other] = [tmp("d-"), repo(), repo("other")];
    const a = await run(data);
    const first = await a.allow(root);
    const { session_id } = await make(a, first);
    await a.end();
    await a.stop();
    rmSync(path.join(data, "chats", session_id, "chat.jsonl")); // as if its message never went out
    const b = await run(data);
    await b.studio.call("phone.set", { remove: first });
    expect(await failed(make(b, await b.allow(other)))).toBe("not_allowed");
    expect(b.started).toEqual([]);
  });

  it("an AI that cannot start leaves no empty chat, and the next try works", async () => {
    const [data, root] = [tmp("d-"), repo()];
    let broken = true;
    const r = await run(data, { fail: () => (broken ? new Error("no such program") : null) });
    const project = await r.allow(root);
    expect(await failed(make(r, project))).not.toBe("ok");
    await r.stop();
    expect((await r.phone.call<{ sessions: unknown[] }>("session.list")).sessions).toEqual([]);
    broken = false;
    expect((await make(r, project)).sent).toBe(true);
  });
});

describe("an old chat written to from the phone", () => {
  const reopened = async (create: Record<string, unknown>, after?: (r: Run, id: string) => Promise<unknown>) => {
    const [data, root] = [tmp("d-"), repo()];
    const r = await run(data);
    const project = await r.allow(root);
    const id = await studioChat(r, root, create);
    await after?.(r, id);
    await r.stop();
    return { data, root, id, project, r: await run(data) };
  };

  it.each([
    ["manual", "manual"],
    ["accept_edits", "accept_edits"],
    ["auto", "auto"],
    ["bypass", "manual"],
  ])("made in %s goes on in %s", async (was, now) => {
    const { r, id } = await reopened({ permission: was, mode: "plan" });
    expect(await r.phone.call("session.history", { session_id: id })).toMatchObject({ running: false, opens_as: now, records: [{ text: "first" }, {}] });
    expect(r.started).toEqual([]);
    await r.phone.call("session.prompt", { session_id: id, text: "go on", permission: "bypass" });
    expect(await r.permOf(id)).toMatchObject({ permMode: now, mode: "plan" });
    expect(r.sent.at(-1)).toContain("go on");
  });

  it("keeps the mode it was put in last, and is in Manual when nobody wrote it down", async () => {
    const a = await reopened({ permission: "auto" }, async (r, id) => {
      await r.studio.call("session.set_permission", { session_id: id, permission: "bypass" });
      await r.studio.call("session.set_permission", { session_id: id, permission: "accept_edits" });
      await r.studio.call("session.set_mode", { session_id: id, mode: "ask" });
    });
    await a.r.phone.call("session.prompt", { session_id: a.id, text: "x" });
    expect(await a.r.permOf(a.id)).toMatchObject({ permMode: "accept_edits", mode: "ask" });

    const b = await reopened({ permission: "auto" });
    const file = logOf(b.data, b.id);
    writeFileSync(file, readFileSync(file, "utf8").split("\n").filter((l) => !l.includes("session.modes")).join("\n"));
    await b.r.phone.call("session.prompt", { session_id: b.id, text: "x" });
    expect(await b.r.permOf(b.id)).toMatchObject({ permMode: "manual", mode: "agent" });
  });

  it("opens for a message of images only (T-342)", async () => {
    const { r, id } = await reopened({});
    expect(await failed(r.phone.call("session.prompt", { session_id: id, text: "", images: [] }))).toContain("text is required");
    expect(r.started).toEqual([]);
    await r.phone.call("session.prompt", { session_id: id, text: "", images: ["data:image/png;base64,iVBORw0KGgo="] });
    expect(r.started).toHaveLength(1);
  });

  it("goes on with its model, and Studio gets what was said before the new message", async () => {
    const { r, id, root } = await reopened({}, async (first, sid) => {
      await first.studio.call("session.prompt", { session_id: sid, text: "second", model: "opus", effort: "low" });
      await first.end();
    });
    await r.phone.call("session.prompt", { session_id: id, text: "third" });
    expect(r.started[0]).toMatchObject({ model: "opus", effort: "low" });
    const mine = r.studio.events.filter((e) => e.session_id === id).map((e) => e.event);
    expect(mine.slice(0, 2).map((e) => e.type)).toEqual(["chat_opened", "user_prompt"]);
    expect(mine[0]).toMatchObject({ workspace: path.resolve(root), title: "first", model: "opus" });
    expect((mine[0]!.records as Array<{ type: string; text?: string }>).filter((x) => x.type === "user").map((x) => x.text)).toEqual(["first", "second"]);
  });

  it("only in an allowed project, and never a new chat when the old one is gone", async () => {
    const { r, id, root, project } = await reopened({});
    const prompt = () => failed(r.phone.call("session.prompt", { session_id: id, text: "x" }));
    const look = () => failed(r.phone.call("session.history", { session_id: id }));
    expect(await failed(r.phone.call("session.create", { reopen_session_id: id }))).toBe("not_open");
    await r.studio.call("phone.set", { chats: false });
    expect([await prompt(), await look()]).toEqual(["chats_off", "ok"]);
    await r.studio.call("phone.set", { chats: true });
    await r.studio.call("phone.set", { remove: project });
    expect([await prompt(), await look()]).toEqual(["not_allowed", "not_allowed"]);
    await r.allow(root);
    rmSync(root, { recursive: true, force: true });
    expect([await prompt(), await look()]).toEqual(["chat_gone", "chat_gone"]);
    expect(await failed(r.phone.call("session.prompt", { session_id: "../x", text: "x" }))).toBe("chat_gone");
    expect(r.started).toEqual([]);
  });

  it("opened by Studio and the phone at once: one AI, and Studio's mode call waits for it", async () => {
    const [data, root] = [tmp("d-"), repo()];
    const first = await run(data);
    await first.allow(root);
    const id = await studioChat(first, root, { permission: "manual" });
    await first.stop();
    const r = await run(data, { slow: 60 });
    const prompt = r.phone.call("session.prompt", { session_id: id, text: "x" });
    await r.opening(id);
    const all = await Promise.all([
      prompt,
      r.studio.call("session.create", { workspace: root, reopen_session_id: id, permission: "bypass" }),
      r.studio.call("session.set_mode", { session_id: id, mode: "plan" }),
      r.phone.call("session.history", { session_id: id }),
    ]);
    expect(r.started.length).toBe(1);
    expect(all[3]).toMatchObject({ running: true });
    expect(await r.permOf(id)).toMatchObject({ permMode: "manual", mode: "plan" });
  });

  it("opened by Studio in Bypass a moment before: the phone's message is refused", async () => {
    const { r, id, root } = await reopened({});
    const open = r.studio.call("session.create", { workspace: root, reopen_session_id: id, permission: "bypass" });
    expect(await failed(r.phone.call("session.prompt", { session_id: id, text: "x" }))).toBe("chat_bypass");
    await open;
    expect([r.started.length, r.sent.length]).toEqual([1, 0]);
  });

  it("deleted while it opens: gone, its AI closed, and the other deletions go on", async () => {
    const [data, root] = [tmp("d-"), repo()];
    const first = await run(data);
    await first.allow(root);
    const [one, two] = [await studioChat(first, root), await studioChat(first, root)];
    await first.stop();
    const r = await run(data, { slow: 60 });
    const prompt = failed(r.phone.call("session.prompt", { session_id: one, text: "x" }));
    await r.opening(one);
    const del = await r.studio.call<{ deleted: string[] }>("session.delete", { session_ids: [one, two] });
    expect(del.deleted).toEqual([one, two]);
    await prompt;
    await wait(40);
    expect([r.closed(), existsSync(logOf(data, one)), r.core.sessions.isLive(one)]).toEqual([1, false, false]);
  });

  it("is not pruned while the phone writes in it", async () => {
    const { r, id, data } = await reopened({});
    const file = logOf(data, id);
    const old = new Date(Date.now() - 40 * 86_400_000).toISOString();
    for (const f of [file, path.join(data, "chats", id, "chat.jsonl")]) writeFileSync(f, readFileSync(f, "utf8").replace(/"ts":"[^"]+"/g, `"ts":"${old}"`));
    const [, pruned] = await Promise.all([r.phone.call("session.prompt", { session_id: id, text: "x" }), r.studio.call<{ deleted: string[] }>("session.prune", { older_than_days: 30 })]);
    expect(pruned.deleted).toEqual([]);
    expect(r.core.sessions.isLive(id)).toBe(true);
  });
});

describe("inCheckoutOf", () => {
  it("knows the project's own checkouts, not a folder that says it is one", async () => {
    const root = repo();
    mkdirSync(path.join(root, "src"));
    const p = { git_dir: path.join(root, ".git") };
    const wt = path.join(tmp("wt-"), "w");
    sh(root, "worktree", "add", "-q", wt);
    expect([await inCheckoutOf(p, root), await inCheckoutOf(p, path.join(root, "src")), await inCheckoutOf(p, wt)]).toEqual([true, true, true]);
    const fake = tmp("fake-");
    writeFileSync(path.join(fake, ".git"), `gitdir: ${p.git_dir}\n`);
    const nested = path.join(root, "nested");
    mkdirSync(nested);
    sh(nested, "init", "-q");
    expect([await inCheckoutOf(p, fake), await inCheckoutOf(p, nested), await inCheckoutOf(p, repo()), await inCheckoutOf(p, path.join(root, "gone"))]).toEqual([false, false, false, false]);
  });
});

describe("what a turn changed (T-327.7)", () => {
  it("is in the history, one file at a time, masked, and only for who may read the chat", async () => {
    const [data, root] = [tmp("d-"), repo()];
    const pw = "hunter2" + "hunter2";
    writeFileSync(path.join(root, "a.ts"), "one\ntwo\n\n");
    writeFileSync(path.join(root, "gone.ts"), "x\n");
    const r = await run(data, { snapshots: true });
    const project = await r.allow(root);
    const { session_id } = await r.studio.call<{ session_id: string }>("session.create", { workspace: root });
    await r.studio.call("session.prompt", { session_id, text: "go" });
    await vi.waitUntil(() => sh(root, "for-each-ref", "refs/silence") !== "", { timeout: 30_000, interval: 100 });
    writeFileSync(path.join(root, "a.ts"), `one\npassword = "${pw}"\n\n`);
    writeFileSync(path.join(root, ".env"), `A=${pw}\n`);
    rmSync(path.join(root, "gone.ts"));
    await r.end();
    await vi.waitUntil(async () => !(await r.phone.call<{ running: boolean }>("session.history", { session_id })).running, { timeout: 30_000, interval: 100 });
    type Rec = { type: string; turn: number; files: Array<{ path: string }> };
    const records = async (c: typeof r.phone) => (await c.call<{ records: Rec[] }>("session.history", { session_id })).records;
    const rec = (await records(r.phone)).find((x) => x.type === "turn_files")!;
    expect(rec).toMatchObject({ total: 3, added: 2, removed: 2, look: { runs: 1, deleted: 1 } });
    expect((await records(r.studio)).some((x) => x.type === "turn_files"), "Studio's history stays as it was").toBe(false);
    const diff = (index: unknown, turn: unknown = rec.turn, c = r.phone) => c.call<Record<string, unknown>>("session.turn_diff", { session_id, turn, index });
    const at = (name: string) => rec.files.findIndex((f) => f.path === name);
    const a = await diff(at("a.ts"));
    expect(a.masked).toBe(true);
    expect(a.diff).toContain("\n-two\n+[REDACTED]\n \n");
    expect((await diff(at("a.ts"), rec.turn, r.studio)).diff).toContain(pw);
    expect(await diff(at(".env"))).toEqual({ secret_file: true });
    expect((await diff(at("gone.ts"))).diff).toContain("\n-x\n");
    expect(await diff(9)).toEqual({ gone: true });
    expect(await diff(0, 7)).toEqual({ gone: true });
    for (const bad of ["0", -1, 1.5, undefined]) expect(await failed(diff(bad))).not.toBe("ok");
    // Closed on the computer: as its history, only in a project the phone may use.
    await r.studio.call("session.close", { session_id });
    expect((await diff(at("a.ts"))).masked).toBe(true);
    await r.studio.call("phone.set", { remove: project });
    expect(await failed(diff(at("a.ts")))).toBe("not_allowed");
    expect(await failed(r.phone.call("session.turn_diff", { session_id: "nope", turn: 1, index: 0 }))).toBe("chat_gone");
    // The snapshots go, the list stays.
    await r.studio.call("phone.set", { allow: root });
    for (const ref of sh(root, "for-each-ref", "--format=%(refname)", "refs/silence").split("\n")) sh(root, "update-ref", "-d", ref);
    expect(await diff(at("a.ts"))).toEqual({ gone: true });
  }, 60_000);

  it("a turn with very many files does not push the answer out of the history", async () => {
    const [data, root] = [tmp("d-"), repo()];
    const r = await run(data);
    await r.allow(root);
    const id = await studioChat(r, root);
    await r.stop();
    const file = path.join(data, "chats", id, "chat.jsonl");
    const last = readFileSync(file, "utf8").trim().split("\n").length;
    const files = Array.from({ length: 15_000 }, (_, i) => ({ path: `generated/some/long/folder/file-${i}.json`, change: "added", by: "other" }));
    writeFileSync(file, `${readFileSync(file, "utf8")}${JSON.stringify({ v: 1, seq: last + 1, ts: new Date().toISOString(), type: "turn_files", turn: 1, files })}\n`);
    const again = await run(data);
    const { records } = await again.phone.call<{ records: Array<{ type: string; total?: number; files?: unknown[] }> }>("session.history", { session_id: id });
    expect(records.map((x) => x.type)).toContain("user");
    expect(records.at(-1)).toMatchObject({ type: "turn_files", total: 15_000 });
    expect(records.at(-1)!.files).toHaveLength(300);
  });
});
