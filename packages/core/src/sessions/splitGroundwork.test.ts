// T-228.2: groundwork for splitting a chat into a worktree mid-chat. The folder a chat works in follows
// its last `session.move`; the worktree switch is kept per chat; a worktree chat keeps its main checkout's
// local rules ("Always allow", deny rules), which are gitignored and so missing from the worktree.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { RpcClient } from "../api/jsonrpc.js";
import { memoryPair } from "../api/transport.js";
import type { Backend, BackendHooks, Decision, StartOptions, ToolCall } from "../backends/types.js";
import { createCoreWithSessions } from "../core.js";
import { EventLog } from "../store/eventLog.js";
import { createWorktree } from "../worktrees/worktrees.js";
import { fakeInfo } from "../testing/fakeInfo.js";

const tmp = (p: string) => mkdtempSync(path.join(os.tmpdir(), p));
const sh = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();

function repo(): string {
  const root = path.join(tmp("sg-parent-"), "shop");
  mkdirSync(root);
  sh(root, "init", "-q", "-b", "main");
  sh(root, "config", "user.name", "t");
  sh(root, "config", "user.email", "t@t");
  sh(root, "config", "core.autocrlf", "false");
  writeFileSync(path.join(root, "a.txt"), "one\n");
  sh(root, "add", ".");
  sh(root, "commit", "-q", "-m", "init");
  return root;
}

function setup() {
  const started: StartOptions[] = [];
  const hooks: BackendHooks[] = [];
  const fake: Backend = {
    info: fakeInfo("claude"),
    start: async (o, h) => {
      started.push(o);
      hooks.push(h);
      return { send: async () => {}, interrupt: async () => {}, close: async () => {} };
    },
  };
  const dataDir = tmp("sg-data-");
  const base = tmp("sg-base-");
  let n = 0;
  const core = createCoreWithSessions({ host: "test", dataDir, home: tmp("sg-home-"), sessions: { backends: { claude: fake }, listExternal: async () => [], snapshot: async () => null, worktreeBase: base, newId: () => `sg-${++n}` } });
  const [a, b] = memoryPair();
  core.server.attach(a);
  const client = new RpcClient(b);
  const events: Array<Record<string, unknown>> = [];
  client.onNotification((m, p) => m === "session.event" && events.push((p as { event: Record<string, unknown> }).event));
  const log = new EventLog(dataDir);
  const startOf = async (id: string) => (await log.read(id)).find((r) => r.body.type === "session.start")!.body as Record<string, unknown>;
  return { client, started, hooks, events, base, log, startOf };
}
type Created = { session_id: string; folder: string; worktree: { path: string; root?: string } | null; reopened?: boolean };

const shell = (command: string, cwd: string): ToolCall => ({ callId: `c-${command}`, kind: "shell", name: "shell", args: { command }, raw: { tool: "Bash", input: { command } }, cwd });
const tick = () => new Promise((r) => setTimeout(r, 30));

describe("split groundwork (T-228.2)", () => {
  it("a chat that moved reopens in its new folder, is listed there, and deleting it removes that worktree", async () => {
    const root = repo();
    const t = setup();
    const a = await t.client.call<Created>("session.create", { workspace: root });
    await t.client.call("session.close", { session_id: a.session_id });
    const w = await createWorktree(root, "shop", "forced", t.base, { name: "mv1" });
    await t.log.append(a.session_id, { type: "session.move", cwd: w.path, turn: 1, from: path.resolve(root) });

    const again = await t.client.call<Created>("session.create", { workspace: root, reopen_session_id: a.session_id });
    expect(again).toMatchObject({ session_id: a.session_id, folder: w.path, reopened: true });
    expect(t.started.at(-1)!.cwd).toBe(w.path);
    expect(again.worktree?.path).toBe(w.path); // the banner and merge card come back (T-166)

    const list = await t.client.call<{ sessions: Array<{ session_id: string; workspace: string }> }>("session.list", { external: false });
    expect(list.sessions.find((x) => x.session_id === a.session_id)?.workspace).toBe(w.path);

    await t.client.call("session.close", { session_id: a.session_id });
    const del = await t.client.call<{ deleted: string[] }>("session.delete", { session_ids: [a.session_id] });
    expect(del.deleted).toEqual([a.session_id]);
    expect(existsSync(w.path)).toBe(false); // found through the move, not the folder it started in
  });

  it("keeps the worktree switch per chat; older chats read as never; a copy in the main checkout inherits it", async () => {
    const root = repo();
    const t = setup();
    const a = await t.client.call<Created>("session.create", { workspace: root, worktree: "auto" });
    expect(await t.startOf(a.session_id)).toMatchObject({ worktree: "auto" });
    const copy = await t.client.call<{ session_id: string }>("session.fork", { session_id: a.session_id });
    expect(await t.startOf(copy.session_id)).toMatchObject({ worktree: "auto" });

    // A chat logged before T-228.2 has no switch: reopened, it counts as "off" (its copy shows it).
    const old = await t.client.call<Created>("session.create", { workspace: root, worktree: "auto" });
    await t.client.call("session.close", { session_id: old.session_id });
    const file = path.join(t.log.dataDir, "sessions", old.session_id, "events.jsonl");
    writeFileSync(file, readFileSync(file, "utf8").replace(/,"worktree":"auto"/, ""));
    expect(await t.startOf(old.session_id)).not.toHaveProperty("worktree");
    await t.client.call<Created>("session.create", { workspace: root, reopen_session_id: old.session_id });
    const oldCopy = await t.client.call<{ session_id: string }>("session.fork", { session_id: old.session_id });
    expect(await t.startOf(oldCopy.session_id)).toMatchObject({ worktree: "off" });

    // A copy of a worktree chat shares that worktree, so it never splits again.
    const inWt = await t.client.call<Created>("session.create", { workspace: root, worktree: "on" });
    const wtCopy = await t.client.call<{ session_id: string }>("session.fork", { session_id: inWt.session_id });
    expect(await t.startOf(wtCopy.session_id)).toMatchObject({ worktree: "off" });
  });

  it("a worktree chat keeps the main checkout's deny rules and saves Always allow there", async () => {
    const root = repo();
    writeFileSync(path.join(root, ".gitignore"), ".claude/settings.local.json\n");
    sh(root, "add", ".");
    sh(root, "commit", "-q", "-m", "ignore");
    mkdirSync(path.join(root, ".claude"));
    const local = path.join(root, ".claude", "settings.local.json");
    writeFileSync(local, JSON.stringify({ permissions: { deny: ["Bash(rm:*)"] } }));
    const t = setup();
    const c = await t.client.call<Created>("session.create", { workspace: root, worktree: "on" });
    expect(c.worktree).not.toBeNull();
    expect(existsSync(path.join(c.folder, ".claude", "settings.local.json"))).toBe(false);
    await t.client.call("session.prompt", { session_id: c.session_id, text: "go" });
    const h = t.hooks.at(-1)!;

    const d = await h.decide(shell("rm -rf build", c.folder));
    expect(d).toMatchObject({ action: "deny", reason: expect.stringContaining("Bash(rm:*)") });

    const pending = h.decide(shell("npm install left-pad", c.folder));
    let perm: Record<string, unknown> | undefined;
    for (let i = 0; i < 100 && !perm; i++) {
      await tick();
      perm = t.events.find((e) => e.type === "permission");
    }
    expect(perm).toBeDefined();
    await t.client.call("session.permission", { session_id: c.session_id, request_id: perm!.request_id, decision: "allow_always" });
    expect((await pending as Decision).action).toBe("allow");
    expect(JSON.parse(readFileSync(local, "utf8")).permissions.allow).toEqual([expect.stringContaining("npm install")]);
    expect(existsSync(path.join(c.folder, ".claude", "settings.local.json"))).toBe(false);
  });
});
