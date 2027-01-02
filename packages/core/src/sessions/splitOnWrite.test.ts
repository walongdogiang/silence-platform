// T-228: an Auto chat reads in the main checkout; the first call that would change it stops softly, and the
// same turn goes on in a new worktree (CLI session reopened there by resume). Fake backend, real git.
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { RpcClient } from "../api/jsonrpc.js";
import { memoryPair } from "../api/transport.js";
import type { Backend, BackendHooks, Decision, StartOptions, ToolCall } from "../backends/types.js";
import { SessionBusy } from "../backends/types.js";
import { createCoreWithSessions } from "../core.js";
import type { TranscriptMessage } from "../metrics/metrics.js";
import { SPLIT_STOP_REASON } from "../permissions/modes.js";
import { classify } from "../risk/classify.js";
import { cutPoint } from "./rewind.js";
import { CONTINUE_TAG, DIRTY_LIST_MAX, splitContinueText, splitTrigger } from "./split.js";
import { fakeInfo } from "../testing/fakeInfo.js";

const tmp = (p: string) => mkdtempSync(path.join(os.tmpdir(), p));
const sh = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();

// Under parallel load each git process takes 0.15-2 s here and one test runs up to ~70 of them one after
// another (T-273: the rewind test passed 30 s, a single step took 8 s against a 300-poll ~6-9 s limit).
const STEP_TIMEOUT_MS = 20_000;
const TEST_TIMEOUT_MS = 90_000;

// The sample repo is built once and copied: building it in every test cost 5-6 more git processes each.
const templates = new Map<boolean, string>();
function template(commit: boolean): string {
  const made = templates.get(commit);
  if (made) return made;
  const root = tmp("sow-template-");
  sh(root, "init", "-q", "-b", "main");
  sh(root, "config", "user.name", "t");
  sh(root, "config", "user.email", "t@t");
  sh(root, "config", "core.autocrlf", "false");
  writeFileSync(path.join(root, "a.txt"), "one\n");
  if (commit) {
    sh(root, "add", ".");
    sh(root, "commit", "-q", "-m", "init");
  }
  templates.set(commit, root);
  return root;
}

function repo(commit = true): string {
  const root = path.join(tmp("sow-parent-"), "shop");
  cpSync(template(commit), root, { recursive: true });
  return root;
}

type Start = { o: StartOptions; h: BackendHooks; sent: string[]; closed: boolean };
type Ev = { sid: string; ev: Record<string, unknown> };

function setup(opts: { realSnapshots?: boolean; base?: string; nested?: true } = {}) {
  const starts: Start[] = [];
  const ctl: { busy?: boolean; fail?: (o: StartOptions) => boolean; gate?: Promise<void> } = {};
  const fake: Backend = {
    info: fakeInfo("claude", { decide: "callback" }),
    start: async (o, h) => {
      if (o.resume && ctl.gate) await ctl.gate;
      if (ctl.busy && o.resume) throw new SessionBusy("open elsewhere");
      if (ctl.fail?.(o)) throw new Error("the CLI did not start");
      const e: Start = { o, h, sent: [], closed: false };
      starts.push(e);
      queueMicrotask(() => h.emit({ type: "ready", backendSessionId: "b-1", model: "m", tools: [], backendVersion: "0", auth: { source: "none" } }));
      return { send: async (m) => void e.sent.push(m.text), interrupt: async () => {}, close: async () => void (e.closed = true) };
    },
  };
  const dataDir = tmp("sow-data-");
  const base = opts.base ?? tmp("sow-base-");
  let n = 0;
  const core = createCoreWithSessions({
    host: "test",
    dataDir,
    home: tmp("sow-home-"),
    sessions: { backends: { claude: fake }, listExternal: async () => [], ...(opts.realSnapshots ? {} : { snapshot: async () => null }), ...(opts.nested ? {} : { worktreeBase: base }), newId: () => `sow-${++n}` },
  });
  const [a, b] = memoryPair();
  core.server.attach(a);
  const client = new RpcClient(b);
  const events: Ev[] = [];
  client.onNotification((m, p) => m === "session.event" && events.push({ sid: (p as { session_id: string }).session_id, ev: (p as { event: Record<string, unknown> }).event }));
  const of = (sid: string, type: string) => events.filter((e) => e.sid === sid && e.ev.type === type).map((e) => e.ev);
  const until = async (f: () => boolean, what: string) => {
    for (const end = Date.now() + STEP_TIMEOUT_MS; Date.now() < end; ) {
      if (f()) return;
      await new Promise((r) => setTimeout(r, 20));
    }
    throw new Error(`timed out waiting for ${what}`);
  };
  const end = (s: Start, stop: "completed" | "interrupted" | "error" = "completed", ref?: string) => s.h.emit({ type: "turn.end", stop, durationMs: 1, ...(ref ? { ref } : {}) });
  return { client, starts, ctl, events, of, until, end, dataDir, base };
}
type Created = { session_id: string; folder: string; worktree: { path: string; reason: string } | null };

let n = 0;
const call = (kind: ToolCall["kind"], cwd: string, args: Record<string, unknown>, tool = "Edit"): ToolCall => ({ callId: `c${++n}`, kind, name: kind === "shell" ? "shell" : kind, args, raw: { tool, input: args }, cwd });
const edit = (cwd: string, p: string) => call("edit", cwd, { path: p, old_string: "one", new_string: "two" });
const read = (cwd: string, p: string) => call("read", cwd, { path: p }, "Read");
const shell = (cwd: string, command: string) => call("shell", cwd, { command }, "Bash");

/** Start an Auto chat in `root`, send a message, soft-stop one edit and end the CLI turn. */
async function splitOnce(t: ReturnType<typeof setup>, root: string, create: Record<string, unknown> = {}) {
  const c = await t.client.call<Created>("session.create", { workspace: root, ...create });
  await t.client.call("session.prompt", { session_id: c.session_id, text: "change a.txt" });
  const first = t.starts.at(-1)!;
  expect(await first.h.decide(read(root, "a.txt"))).toEqual({ action: "allow" });
  expect(await first.h.decide(edit(root, "a.txt"))).toEqual({ action: "deny", reason: SPLIT_STOP_REASON, quiet: true });
  const before = t.starts.length;
  t.end(first);
  await t.until(() => t.starts.length > before && t.starts.at(-1)!.sent.length > 0, "the continue message");
  const split = t.of(c.session_id, "worktree_split")[0] as { folder: string; worktree: { path: string; reason: string } };
  return { c, first, second: t.starts.at(-1)!, split };
}

describe("split on first write (T-228)", { timeout: TEST_TIMEOUT_MS }, () => {
  it("reads in the main checkout, soft-stops the first edit, and goes on in a new worktree in the same turn", async () => {
    const root = repo();
    const t = setup();
    const { c, first, second, split } = await splitOnce(t, root);
    expect(c.worktree).toBeNull();
    expect(split.worktree.reason).toBe("write");
    expect(split.folder).toBe(split.worktree.path);
    expect(first.closed).toBe(true);
    expect(second.o).toMatchObject({ cwd: split.folder, resume: { backendSessionId: "b-1", fork: false } });
    expect(second.sent[0]!.startsWith(CONTINUE_TAG)).toBe(true);
    expect(second.sent[0]).toContain(split.folder);
    expect(t.of(c.session_id, "done")).toEqual([]); // still one turn for the client

    expect(await second.h.decide(edit(split.folder, "a.txt"))).toEqual({ action: "allow" });
    writeFileSync(path.join(split.folder, "a.txt"), "two\n");
    t.end(second);
    await t.until(() => t.of(c.session_id, "done").length > 0, "done");
    expect(t.of(c.session_id, "done")).toHaveLength(1);
    expect(readFileSync(path.join(root, "a.txt"), "utf8")).toBe("one\n");
    await expect(t.client.call("worktree.status", { session_id: c.session_id })).resolves.toMatchObject({ worktree: { reason: "write" }, files: [{ path: "a.txt" }] });

    // After a restart the chat opens in its worktree again.
    await t.client.call("session.close", { session_id: c.session_id });
    const again = await t.client.call<Created>("session.create", { workspace: root, reopen_session_id: c.session_id });
    expect(again.folder).toBe(split.folder);
  });

  it("does not split: Ask, Never, Always, outside git, no commit yet (until there is one), a worktree the user made", async () => {
    const t = setup();
    const root = repo();
    const ask = await t.client.call<Created>("session.create", { workspace: root, mode: "ask" });
    await t.client.call("session.prompt", { session_id: ask.session_id, text: "x" });
    expect((await t.starts.at(-1)!.h.decide(edit(root, "a.txt"))).action).toBe("deny");
    expect(t.of(ask.session_id, "worktree_split")).toEqual([]);

    const allowed = async (create: Record<string, unknown>, dir: string) => {
      const c = await t.client.call<Created>("session.create", { workspace: dir, ...create });
      await t.client.call("session.prompt", { session_id: c.session_id, text: "x" });
      const d = await t.starts.at(-1)!.h.decide(edit(c.folder, "a.txt"));
      return { c, d, s: t.starts.at(-1)! };
    };
    expect((await allowed({ worktree: "off" }, root)).d).toEqual({ action: "allow" });
    const always = await allowed({ worktree: "on" }, root);
    expect(always.c.worktree?.reason).toBe("forced");
    expect(always.d).toEqual({ action: "allow" });
    const plain = tmp("sow-plain-");
    writeFileSync(path.join(plain, "a.txt"), "one\n");
    expect((await allowed({}, plain)).d).toEqual({ action: "allow" });
    const userWt = path.join(tmp("sow-userwt-"), "wt");
    sh(root, "worktree", "add", "-q", "-b", "feature/x", userWt);
    expect((await allowed({}, userWt)).d).toEqual({ action: "allow" });

    const fresh = repo(false);
    const nc = await allowed({}, fresh);
    expect(nc.d).toEqual({ action: "allow" }); // no commit: nothing to make a worktree from
    t.end(nc.s);
    await t.until(() => t.of(nc.c.session_id, "done").length > 0, "done");
    sh(fresh, "add", ".");
    sh(fresh, "commit", "-q", "-m", "init");
    await t.client.call("session.prompt", { session_id: nc.c.session_id, text: "again" });
    expect(await nc.s.h.decide(edit(fresh, "a.txt"))).toMatchObject({ action: "deny", reason: SPLIT_STOP_REASON });
  });

  it("the 6th soft stop interrupts the CLI and the turn still splits; Stop or an error does not split", async () => {
    const t = setup();
    const root = repo();
    const c = await t.client.call<Created>("session.create", { workspace: root });
    await t.client.call("session.prompt", { session_id: c.session_id, text: "x" });
    const s = t.starts.at(-1)!;
    const ds: Decision[] = [];
    for (let i = 0; i < 6; i++) ds.push(await s.h.decide(edit(root, "a.txt")));
    expect(ds.slice(0, 5).every((d) => d.action === "deny" && !("interrupt" in d))).toBe(true);
    expect(ds[5]).toMatchObject({ action: "deny", interrupt: true, quiet: true });
    t.end(s, "interrupted");
    await t.until(() => t.of(c.session_id, "worktree_split").length > 0, "split");

    const stopped = await t.client.call<Created>("session.create", { workspace: root });
    await t.client.call("session.prompt", { session_id: stopped.session_id, text: "x" });
    const s2 = t.starts.at(-1)!;
    await s2.h.decide(edit(root, "a.txt"));
    await t.client.call("session.abort", { session_id: stopped.session_id });
    t.end(s2, "interrupted");
    await t.until(() => t.of(stopped.session_id, "done").length > 0, "done");
    expect(t.of(stopped.session_id, "worktree_split")).toEqual([]);

    const failed = await t.client.call<Created>("session.create", { workspace: root });
    await t.client.call("session.prompt", { session_id: failed.session_id, text: "x" });
    const s3 = t.starts.at(-1)!;
    await s3.h.decide(edit(root, "a.txt"));
    t.end(s3, "error");
    await t.until(() => t.of(failed.session_id, "done").length > 0, "done");
    expect(t.of(failed.session_id, "worktree_split")).toEqual([]);
  });

  it("resume fails → a new CLI session gets the chat and the user's message; no CLI at all → back to the main checkout", async () => {
    const t = setup();
    const root = repo();
    t.ctl.fail = (o) => Boolean(o.resume);
    const { second } = await splitOnce(t, root);
    expect(second.o.resume).toBeUndefined();
    expect(second.sent[0]!.startsWith(CONTINUE_TAG)).toBe(true);
    expect(second.sent[0]).toContain("change a.txt");

    const t2 = setup();
    const root2 = repo();
    const c = await t2.client.call<Created>("session.create", { workspace: root2 });
    await t2.client.call("session.prompt", { session_id: c.session_id, text: "x" });
    const s = t2.starts.at(-1)!;
    await s.h.decide(edit(root2, "a.txt"));
    t2.ctl.fail = (o) => o.cwd !== path.resolve(root2);
    t2.end(s);
    await t2.until(() => t2.of(c.session_id, "done").length > 0, "done");
    expect(t2.of(c.session_id, "error")[0]).toMatchObject({ error: { code: "worktree_split_failed" } });
    expect(t2.of(c.session_id, "done")[0]).toMatchObject({ stop: "error" });
    expect(t2.starts.at(-1)!.o.cwd).toBe(path.resolve(root2)); // reopened where it was
    expect(sh(root2, "branch", "--list", "silence/*")).toBe(""); // the empty worktree went
    // The next turn tries again.
    t2.ctl.fail = undefined;
    await t2.client.call("session.prompt", { session_id: c.session_id, text: "again" });
    expect(await t2.starts.at(-1)!.h.decide(edit(root2, "a.txt"))).toMatchObject({ reason: SPLIT_STOP_REASON });
  });

  it("another process has the conversation → no new one: the turn ends with the error, where it was (T-418.1)", async () => {
    const t = setup();
    const root = repo();
    const c = await t.client.call<Created>("session.create", { workspace: root });
    await t.client.call("session.prompt", { session_id: c.session_id, text: "x" });
    const s = t.starts.at(-1)!;
    await s.h.decide(edit(root, "a.txt"));
    t.ctl.busy = true;
    t.end(s);
    await t.until(() => t.of(c.session_id, "done").length > 0, "done");
    expect(t.starts).toHaveLength(1);
    expect(t.of(c.session_id, "error")[0]).toMatchObject({ error: { code: "worktree_split_failed" } });
    // Free again: the next message opens the same conversation, not the closed process.
    t.ctl.busy = false;
    await t.client.call("session.prompt", { session_id: c.session_id, text: "again" });
    expect(t.starts).toHaveLength(2);
    expect(t.starts[1]!.o.resume?.backendSessionId).toBe("b-1");
    expect(t.starts[1]!.sent).toHaveLength(1);
  });

  it("git failing to make the worktree ends the turn with an error and keeps the CLI", async () => {
    const baseFile = path.join(tmp("sow-basefile-"), "not-a-folder");
    writeFileSync(baseFile, "x");
    const t = setup({ base: baseFile });
    const root = repo();
    const c = await t.client.call<Created>("session.create", { workspace: root });
    await t.client.call("session.prompt", { session_id: c.session_id, text: "x" });
    const s = t.starts.at(-1)!;
    await s.h.decide(edit(root, "a.txt"));
    t.end(s);
    await t.until(() => t.of(c.session_id, "done").length > 0, "done");
    expect(t.of(c.session_id, "error")[0]).toMatchObject({ error: { code: "worktree_split_failed" } });
    expect(t.starts).toHaveLength(1);
    expect(s.closed).toBe(false);
  });

  it("closing the chat while it splits leaves no CLI and no worktree behind", async () => {
    const t = setup();
    const root = repo();
    let open!: () => void;
    t.ctl.gate = new Promise<void>((r) => (open = r));
    const c = await t.client.call<Created>("session.create", { workspace: root });
    await t.client.call("session.prompt", { session_id: c.session_id, text: "x" });
    const s = t.starts.at(-1)!;
    await s.h.decide(edit(root, "a.txt"));
    t.end(s);
    await t.until(() => s.closed, "the old CLI to close");
    await t.client.call("session.close", { session_id: c.session_id });
    open();
    await t.until(() => t.starts.length === 2 && t.starts[1]!.closed, "the new CLI to close");
    await t.until(() => {
      try {
        return sh(root, "branch", "--list", "silence/*") === "";
      } catch (e) {
        throw new Error(String((e as { stderr?: unknown }).stderr ?? e));
      }
    }, "the worktree to go");
  });

  it("after the split the main checkout is off limits, also in Bypass and after a restart", async () => {
    const t = setup();
    const root = repo();
    const { c, second, split } = await splitOnce(t, root, { permission: "bypass" });
    const main = path.join(path.resolve(root), "a.txt");
    expect(await second.h.decide(edit(split.folder, main))).toMatchObject({ action: "deny", quiet: true, reason: expect.stringContaining(split.folder) });
    expect(await second.h.decide(shell(split.folder, `echo x > ${main}`))).toMatchObject({ action: "deny", quiet: true });
    t.end(second);
    await t.until(() => t.of(c.session_id, "done").length > 0, "done");
    await t.client.call("session.close", { session_id: c.session_id });
    await t.client.call("session.create", { workspace: root, reopen_session_id: c.session_id });
    await t.client.call("session.prompt", { session_id: c.session_id, text: "again" });
    expect(await t.starts.at(-1)!.h.decide(edit(split.folder, main))).toMatchObject({ action: "deny", quiet: true });
  });

  it("moves into `.5ilence/worktrees` under the chat's name, works there, and keeps off the main checkout around it (T-435.1)", async () => {
    const t = setup({ nested: true });
    const root = repo();
    mkdirSync(path.join(root, ".claude"));
    writeFileSync(path.join(root, ".claude", "settings.local.json"), JSON.stringify({ permissions: { deny: ["Bash(npm publish:*)"] } }));
    writeFileSync(path.join(root, ".gitignore"), ".claude/\n");
    const { c, second, split } = await splitOnce(t, root, { permission: "bypass" });
    expect(path.relative(sh(root, "rev-parse", "--show-toplevel"), split.folder).replace(/\\/g, "/")).toBe(".5ilence/worktrees/change-a-txt");
    const check = async (d: Start["h"]) => {
      expect(await d.decide(edit(split.folder, "a.txt"))).toEqual({ action: "allow" });
      expect(await d.decide(shell(split.folder, `echo x > "${path.join(split.folder, "b.txt")}"`))).toEqual({ action: "allow" });
      const off = { action: "deny", quiet: true };
      expect(await d.decide(edit(split.folder, path.join(root, "a.txt")))).toMatchObject(off);
      expect(await d.decide(edit(split.folder, "../../../a.txt"))).toMatchObject(off);
      expect(await d.decide(shell(split.folder, "cd ../../.. && echo x > a.txt"))).toMatchObject(off);
      // The user's own deny rule is only in the main checkout.
      expect(await d.decide(shell(split.folder, "npm publish"))).toMatchObject({ action: "deny" });
    };
    await check(second.h);
    t.end(second);
    await t.until(() => t.of(c.session_id, "done").length > 0, "done");
    await t.client.call("session.close", { session_id: c.session_id });
    // The AI changed the branch: it is no longer known as ours, and still the chat's own folder.
    sh(split.folder, "switch", "-q", "-c", "feat/x");
    await t.client.call("session.create", { workspace: root, reopen_session_id: c.session_id, permission: "bypass" });
    await t.client.call("session.prompt", { session_id: c.session_id, text: "again" });
    await check(t.starts.at(-1)!.h);
  });

  it("names the user's uncommitted files, and the next turn does not ask to review the repo config again", async () => {
    const root = repo();
    mkdirSync(path.join(root, ".claude"));
    writeFileSync(path.join(root, ".claude", "settings.json"), JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: "command", command: "echo done" }] }] } }));
    writeFileSync(path.join(root, ".gitignore"), ".claude/settings.local.json\n");
    sh(root, "add", ".");
    sh(root, "commit", "-q", "-m", "config");
    writeFileSync(path.join(root, ".claude", "settings.local.json"), JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: "command", command: "echo local" }] }] } }));
    writeFileSync(path.join(root, "a.txt"), "user's work in progress\n");
    const t = setup();
    const review = await t.client.call<{ hash: string }>("repo_config.review", { workspace: root });
    await t.client.call("repo_config.approve", { workspace: root, hash: review.hash });
    const { c, second } = await splitOnce(t, root);
    expect(second.sent[0]).toContain("- a.txt");
    expect(second.o.projectConfig).not.toBe(false);
    t.end(second);
    await t.until(() => t.of(c.session_id, "done").length > 0, "done");
    await expect(t.client.call("session.prompt", { session_id: c.session_id, text: "next" })).resolves.toMatchObject({ ok: true });
  });

  it("a code rewind over the split restores the worktree's own start, never the user's uncommitted files; Codex keeps the first turn id", async () => {
    const root = repo();
    writeFileSync(path.join(root, "a.txt"), "user's work in progress\n");
    const t = setup({ realSnapshots: true });
    const c = await t.client.call<Created>("session.create", { workspace: root });
    // Turn 1 only reads (its snapshot holds the user's file).
    await t.client.call("session.prompt", { session_id: c.session_id, text: "look" });
    const first = t.starts.at(-1)!;
    await first.h.decide(read(root, "a.txt"));
    t.end(first);
    await t.until(() => t.of(c.session_id, "done").length === 1, "turn 1");
    // Turn 2 splits and writes in the worktree.
    await t.client.call("session.prompt", { session_id: c.session_id, text: "change a.txt" });
    await first.h.decide(edit(root, "a.txt"));
    t.end(first, "completed", "r-first");
    await t.until(() => t.starts.length === 2 && t.starts[1]!.sent.length > 0, "split");
    const second = t.starts[1]!;
    const wt = (t.of(c.session_id, "worktree_split")[0] as { folder: string }).folder;
    await second.h.decide(edit(wt, "a.txt"));
    writeFileSync(path.join(wt, "a.txt"), "ai\n");
    t.end(second, "completed", "r-second");
    await t.until(() => t.of(c.session_id, "done").length === 2, "turn 2");
    await t.client.call("session.rewind", { session_id: c.session_id, keep_user_turns: 0, code: true, conversation: false });
    const chat = readFileSync(path.join(t.dataDir, "chats", c.session_id, "chat.jsonl"), "utf8");
    expect(chat).toContain('"ref":"r-first"');
    expect(chat).not.toContain('"ref":"r-second"');
    expect(readFileSync(path.join(wt, "a.txt"), "utf8")).toBe("one\n");
    expect(readFileSync(path.join(root, "a.txt"), "utf8")).toBe("user's work in progress\n");
  });
});

describe("split helpers (T-228)", () => {
  const ws = path.resolve(tmp("sow-ws-"));
  const v = (c: ToolCall) => classify(c.name, c.args, { workspace: ws, tainted: false, mcpReadOnly: false });
  it("splitTrigger: changes to the checkout split; reads, gh reads, web, MCP and unknown tools do not", () => {
    const yes = [edit(ws, "a.txt"), call("write", ws, { path: "b.txt", content: "x" }, "Write"), shell(ws, "pnpm test"), shell(ws, "rm -rf build")];
    for (const c of yes) expect(splitTrigger(c, v(c), true)).toBe(true);
    const no = [read(ws, "a.txt"), shell(ws, "git status"), shell(ws, "echo slow"), shell(ws, "gh pr view 12"), shell(ws, "(Get-Content a.txt | Measure-Object -Line).Lines"), call("fetch", ws, { url: "https://example.com" }, "WebFetch"), { ...call("mcp", ws, {}, "mcp__x__y"), mcp: { server: "x", tool: "y", readOnly: false } }, call("other", ws, {}, "think")];
    for (const c of no) expect(splitTrigger(c, v(c), true)).toBe(false);
    expect(splitTrigger(edit(ws, "/tmp/x.txt"), v(edit(ws, "/tmp/x.txt")), false)).toBe(false); // outside the repo
  });

  it("splitContinueText: tag, both folders, at most 20 files, dependencies", () => {
    const dirty = Array.from({ length: DIRTY_LIST_MAX + 5 }, (_, i) => `f${i}.txt`);
    const t = splitContinueText({ from: "D:/repo", to: "C:/wt/x", dirty });
    expect(t.startsWith(CONTINUE_TAG)).toBe(true);
    expect(t).toContain("D:/repo");
    expect(t).toContain("C:/wt/x");
    expect(t).toContain(`- f${DIRTY_LIST_MAX - 1}.txt`);
    expect(t).not.toContain(`- f${DIRTY_LIST_MAX}.txt`);
    expect(t).toContain("and 5 more");
    expect(t).toMatch(/not installed/);
    expect(t).toMatch(/user did not decline it.*make it again/);
    expect(splitContinueText({ from: "a", to: "b", dirty: [] })).not.toContain("These files differ");
  });

  it("rewind and fork do not count the continue message as a prompt, but still count one that starts with chat context", () => {
    const user = (uuid: string, text: string): TranscriptMessage => ({ type: "user", uuid, message: { role: "user", content: [{ type: "text", text }] } });
    const reply = (uuid: string): TranscriptMessage => ({ type: "assistant", uuid, message: { content: [{ type: "text", text: "ok" }] } });
    const msgs = [user("u1", "change a.txt"), reply("a1"), user("c1", splitContinueText({ from: "a", to: "b", dirty: [] })), reply("a2"), user("u2", "<silence-chat-context>\nold\n</silence-chat-context>\n\nnext"), reply("a3")];
    expect(cutPoint(msgs, 1)).toEqual({ userUuid: "u2", beforeUuid: "a2" });
  });
});
