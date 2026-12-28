// fs.*, terminal.* and core.data_dir over JSON-RPC (roadmap 2.1b).
import { mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { RpcClient } from "../api/jsonrpc.js";
import { memoryPair } from "../api/transport.js";
import type { Backend } from "../backends/types.js";
import { createCoreWithSessions } from "../core.js";
import type { Pty, PtyOptions } from "./terminals.js";
import { fakeInfo } from "../testing/fakeInfo.js";

const tmp = (p: string) => realpathSync(mkdtempSync(path.join(os.tmpdir(), p)));

function setup() {
  const ws = tmp("rpc-ws-");
  writeFileSync(path.join(ws, "a.txt"), "hi");
  const dataDir = tmp("rpc-data-");
  const ptys: Array<{ opts: PtyOptions; written: string[]; sizes: number[][]; killed: boolean; emit: (d: string) => void; exit: (code: number) => void }> = [];
  const fake: Backend = {
    info: fakeInfo("claude"),
    start: async () => ({ send: async () => {}, interrupt: async () => {}, close: async () => {} }),
  };
  const core = createCoreWithSessions({
    host: "test",
    dataDir,
    home: tmp("rpc-home-"),
    sessions: { backends: { claude: fake }, listExternal: async () => [], snapshot: async () => null, worktreeBase: tmp("rpc-wt-") },
    killRun: async (pid) => ptys[pid - 1]!.exit(1),
    spawnPty: (opts): Pty => {
      let cb: (d: string) => void = () => undefined;
      const rec = { opts, written: [] as string[], sizes: [] as number[][], killed: false, emit: (d: string) => cb(d), exit: (c: number) => done(c) };
      let done: (code: number) => void = () => undefined;
      ptys.push(rec);
      return {
        write: (d) => rec.written.push(d),
        resize: (c, r) => rec.sizes.push([c, r]),
        kill: () => (rec.killed = true),
        onData: (c) => (cb = c),
        pid: ptys.length,
        onExit: (c) => (done = c),
      };
    },
  });
  const [a, b] = memoryPair();
  core.server.attach(a);
  const client = new RpcClient(b);
  const events: unknown[] = [];
  client.onNotification((m, p) => {
    if (m === "session.event") events.push(p);
  });
  return { client, ws, dataDir, ptys, events };
}

describe("core fs.* RPC", () => {
  it("serves tree, read and read_image, and refuses paths outside", async () => {
    const t = setup();
    writeFileSync(path.join(t.ws, "p.gif"), "GIF89a");
    const tree = await t.client.call<{ tree: string }>("fs.tree", { workspace: t.ws, max_entries: 400 });
    expect(tree.tree.split("\n")).toEqual(expect.arrayContaining(["a.txt", "p.gif"]));
    await expect(t.client.call("fs.read", { workspace: t.ws, path: "a.txt" })).resolves.toEqual({ text: "hi" });
    await expect(t.client.call("fs.read_image", { workspace: t.ws, path: "p.gif" })).resolves.toMatchObject({ path: "p.gif", mime: "image/gif", bytes: 6 });
    await expect(t.client.call("fs.read", { workspace: t.ws, path: "../x" })).rejects.toThrow(/escapes workspace/);
    await expect(t.client.call("fs.read", { path: "a.txt" })).rejects.toThrow(/workspace is required/);
  });
});

describe("core terminal.* RPC", () => {
  it("runs one terminal per core chat in its folder, streams output, stops on close", async () => {
    const t = setup();
    const { session_id } = await t.client.call<{ session_id: string }>("session.create", { workspace: t.ws });
    await t.client.call("terminal.start", { session_id, cols: 100, rows: 16 });
    expect(t.ptys[0]!.opts).toEqual({ cwd: path.resolve(t.ws), cols: 100, rows: 16 });
    await t.client.call("terminal.write", { session_id, data: "dir\r" });
    expect(t.ptys[0]!.written).toEqual(["dir\r"]);
    t.ptys[0]!.emit("a.txt\n");
    await new Promise((r) => setImmediate(r));
    expect(t.events).toContainEqual({ session_id, event: { type: "terminal", data: "a.txt\n" } });
    await t.client.call("session.close", { session_id });
    expect(t.ptys[0]!.killed).toBe(true);
    await expect(t.client.call("terminal.write", { session_id, data: "x" })).rejects.toThrow(/no terminal/);
  });

  it("if_missing keeps the running shell; resize follows the pane (T-080, T-081)", async () => {
    const t = setup();
    const { session_id } = await t.client.call<{ session_id: string }>("session.create", { workspace: t.ws });
    await expect(t.client.call("terminal.start", { session_id, cols: 120, rows: 30, if_missing: true })).resolves.toEqual({ ok: true, started: true });
    await expect(t.client.call("terminal.start", { session_id, cols: 120, rows: 30, if_missing: true })).resolves.toEqual({ ok: true, started: false });
    expect(t.ptys).toHaveLength(1);
    expect(t.ptys[0]!.killed).toBe(false);
    await t.client.call("terminal.resize", { session_id, cols: 90, rows: 20 });
    expect(t.ptys[0]!.sizes).toEqual([[90, 20]]);
    await expect(t.client.call("terminal.start", { session_id: "gone", if_missing: true })).rejects.toThrow(/unknown session/);
  });

  it("refuses a chat the core does not know", async () => {
    const t = setup();
    await expect(t.client.call("terminal.start", { session_id: "nope" })).rejects.toThrow(/unknown session/);
    expect(t.ptys).toHaveLength(0);
  });
});

describe("core.data_dir", () => {
  it("returns the core's data folder", async () => {
    const t = setup();
    await expect(t.client.call("core.data_dir")).resolves.toEqual({ path: t.dataDir });
  });
});

describe("terminal.run (T-394)", () => {
  const cardOf = async () => {
    const t = setup();
    const { session_id } = await t.client.call<{ session_id: string }>("session.create", { workspace: t.ws });
    const run = (command: string, more: object = {}) => t.client.call<Record<string, unknown>>("terminal.run", { session_id, run_id: "r1", command, cwd: path.resolve(t.ws), ...more });
    return { ...t, session_id, run };
  };

  it("runs in the chat's folder, streams under its id and says how it ended", async () => {
    const t = await cardOf();
    await expect(t.run("git status")).resolves.toMatchObject({ state: "started", run: { run_id: "r1", command: "git status", cwd: path.resolve(t.ws) } });
    expect(t.ptys[0]!.opts.run?.args.join(" ")).toContain("git status");
    t.ptys[0]!.emit("clean");
    await t.client.call("terminal.write", { session_id: t.session_id, run_id: "r1", data: "y\r" });
    expect(t.ptys[0]!.written).toEqual(["y\r"]);
    await expect(t.client.call("session.running")).resolves.toMatchObject({ commands: 1 });
    t.ptys[0]!.exit(2);
    await new Promise((r) => setImmediate(r));
    expect(t.events).toContainEqual({ session_id: t.session_id, event: { type: "terminal", run_id: "r1", data: "clean", tail: ["clean"] } });
    expect(t.events).toContainEqual({ session_id: t.session_id, event: { type: "terminal_exit", run_id: "r1", code: 2, ms: expect.any(Number) } });
    await expect(t.client.call("terminal.runs", { session_id: t.session_id })).resolves.toMatchObject({ runs: [{ run_id: "r1", output: "clean", ended: { code: 2 } }] });
  });

  it("asks for an unknown command once, for a deleting one each time, and never runs a hard block", async () => {
    const t = await cardOf();
    const asked = await t.run("some-tool --go");
    expect(asked).toMatchObject({ state: "ask", ask: "first" });
    await expect(t.run("some-tool --go", { confirmed: ["GIT_READ"] })).resolves.toMatchObject({ state: "ask" });
    await expect(t.run("some-tool --go", { confirmed: asked.codes })).resolves.toMatchObject({ state: "started" });
    await expect(t.run("some-tool --go", { run_id: "r2" })).resolves.toMatchObject({ state: "started" });
    const reset = await t.run("git reset --hard", { run_id: "r3" });
    expect(reset).toMatchObject({ state: "ask", ask: "always" });
    await expect(t.run("git reset --hard", { run_id: "r3", confirmed: reset.codes })).resolves.toMatchObject({ state: "started" });
    await expect(t.run("git reset --hard", { run_id: "r4" })).resolves.toMatchObject({ state: "ask" });
    const blocked = await t.run("rm -rf /", { run_id: "r5" });
    expect(blocked).toMatchObject({ state: "blocked" });
    await expect(t.run("rm -rf /", { run_id: "r5", confirmed: blocked.codes })).resolves.toMatchObject({ state: "blocked" });
    expect(t.ptys).toHaveLength(3);
  });

  it("does not run in another folder than the card names, nor more than one line", async () => {
    const t = await cardOf();
    await expect(t.run("git status", { cwd: path.dirname(t.ws) })).resolves.toEqual({ state: "moved", cwd: path.resolve(t.ws) });
    await expect(t.run("git status\nrm x")).rejects.toThrow(/one line/);
    expect(t.ptys).toHaveLength(0);
  });

  it("gives the AI the end of the output with secrets masked, and the chat asks for more from then on", async () => {
    const t = await cardOf();
    await t.run("git status");
    t.ptys[0]!.emit("API_KEY=sk-ant-api03-abcdefghijklmnopqrstuvwxyz\r\nfailed\r\n");
    const { text } = await t.client.call<{ text: string }>("terminal.run_report", { session_id: t.session_id, run_id: "r1" });
    expect(text).toContain("failed");
    expect(text).not.toContain("abcdefghijklmnop");
    await expect(t.run("git pull", { run_id: "r2" })).resolves.toMatchObject({ state: "ask", ask: "always" });
  });

  it("runs for a chat that is not open any more; closing one ends its commands first", async () => {
    const t = await cardOf();
    await t.run("git status");
    await t.client.call("session.close", { session_id: t.session_id });
    await expect(t.client.call("session.running")).resolves.toMatchObject({ commands: 0 });
    await expect(t.client.call("terminal.runs", { session_id: t.session_id })).resolves.toEqual({ runs: [] });
    await expect(t.run("git status")).resolves.toMatchObject({ state: "started" });
    await expect(t.client.call("terminal.run", { session_id: "nope", run_id: "r", command: "git status" })).resolves.toEqual({ state: "no_folder" });
  });
});
