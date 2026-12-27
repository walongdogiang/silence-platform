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
  const ptys: Array<{ opts: PtyOptions; written: string[]; sizes: number[][]; killed: boolean; emit: (d: string) => void }> = [];
  const fake: Backend = {
    info: fakeInfo("claude"),
    start: async () => ({ send: async () => {}, interrupt: async () => {}, close: async () => {} }),
  };
  const core = createCoreWithSessions({
    host: "test",
    dataDir,
    home: tmp("rpc-home-"),
    sessions: { backends: { claude: fake }, listExternal: async () => [], snapshot: async () => null, worktreeBase: tmp("rpc-wt-") },
    spawnPty: (opts): Pty => {
      let cb: (d: string) => void = () => undefined;
      const rec = { opts, written: [] as string[], sizes: [] as number[][], killed: false, emit: (d: string) => cb(d) };
      ptys.push(rec);
      return {
        write: (d) => rec.written.push(d),
        resize: (c, r) => rec.sizes.push([c, r]),
        kill: () => (rec.killed = true),
        onData: (c) => (cb = c),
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
