// `mcp.*` as Studio calls it, on a real core: the audit and every other file of the core stay without the key.
import { randomBytes } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { expect, it } from "vitest";
import { Vault } from "../accounts/vault.js";
import { RpcClient } from "../api/jsonrpc.js";
import { memoryPair } from "../api/transport.js";
import { REMOTE_ALLOW } from "../api/remote.js";
import { createCoreWithSessions } from "../core.js";
import type { McpCheckResult, McpServersResult, McpServerView } from "./types.js";
import { stdioServer } from "./fakeServer.testkit.js";

const KEY = "made-up-KEY-0123456789";

it("adds, checks and approves a server; the key is in no answer, error or file; not for the phone", async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "mcp-rpc-"));
  const dataDir = path.join(root, "data");
  const vault = new Vault();
  vault.setKey(randomBytes(32));
  const core = createCoreWithSessions({ host: "test", dataDir, home: path.join(root, "home"), vault, sessions: { listExternal: async () => [], snapshot: async () => null, claudeDir: path.join(root, "claude") } });
  try {
    const [x, y] = memoryPair();
    core.server.attach(x);
    const studio = new RpcClient(y);
    const said: unknown[] = [];
    const call = async <T>(method: string, params?: unknown): Promise<T> => {
      const r = await studio.call<T>(method, params).catch((e: Error & { data?: unknown }) => ({ error: e.message, data: e.data }) as T);
      said.push(r);
      return r;
    };
    const { command, args } = stdioServer(root);
    const server = { type: "stdio", name: "files", command, args, vars: [{ name: "API_KEY", value: KEY }] };
    const { id } = await call<McpServerView>("mcp.save", server);
    const c = await call<McpCheckResult>("mcp.check", { id, revision: 1 });
    expect(await call("mcp.approve", { id, revision: c.revision, hash: c.hash })).toMatchObject({ enabled: true, tools: 2 });
    expect(await call("mcp.check", { id })).toMatchObject({ data: { code: "stale" } });
    expect(await call("mcp.tools", { id })).toMatchObject({ tools: [{ name: "echo" }, { name: "leak" }] });
    await core.mcp.grant(id, c.revision + 1, "echo", root);
    // Half of a pair must not mean all of them.
    for (const half of [{ dir: root }, { tool: "echo" }, { dir: root, tool: "" }]) expect(await call("mcp.revoke", { id, ...half })).toMatchObject({ error: expect.stringContaining("is required") });
    expect(await call("mcp.revoke", { id, dir: root, tool: "leak" })).toMatchObject({ allowed: [{ dir: root, tool: "echo" }] });
    expect(await call("mcp.revoke", { id })).toMatchObject({ allowed: [] });
    expect(await call("mcp.check_cancel", { id })).toEqual({ ok: true });
    // Typed into a field that is shown: the user sees it there, but it is on no disk.
    for (const seen of [{ ...server, name: KEY }, { ...server, name: "b", command: KEY }]) await studio.call("mcp.remove", { id: (await studio.call<McpServerView>("mcp.save", seen)).id });
    for (const bad of [{ ...server, name: "c", args: ["--key", KEY, `--token=${KEY}`] }, { ...server, name: "d", vars: [{ name: `${KEY}!`, value: KEY }] }, { ...server, name: "e", vars: KEY }, { ...server, name: "f", type: KEY }, { ...server, name: "g", type: "http", url: `ftp://${KEY}` }])
      expect(await call("mcp.save", bad).then((r) => (r as { id?: string; error?: string }).error ?? "kept"), JSON.stringify(Object.keys(bad))).not.toContain(KEY);
    expect(await call("mcp.set_enabled", { id, enabled: false })).toMatchObject({ enabled: false });
    expect((await call<McpServersResult>("mcp.list")).servers[0]).toMatchObject({ name: "files", approved: true, vars: [{ name: "API_KEY", secret: true }] });
    await call("mcp.remove", { id });
    expect(await call("mcp.check", { id, revision: 1 })).toMatchObject({ data: { code: "not_found" } });

    const [p, q] = memoryPair();
    core.server.attach(p, { origin: "remote", allow: REMOTE_ALLOW });
    const phone = new RpcClient(q);
    for (const m of ["list", "save", "remove", "set_enabled", "check", "check_cancel", "tools", "revoke", "approve", "reset"]) await expect(phone.call(`mcp.${m}`, { id }), m).rejects.toThrow();
    // Were one let through by the list one day, it refuses by itself.
    const [r, s] = memoryPair();
    core.server.attach(r, { origin: "remote", allow: new Set(["mcp.list"]) });
    await expect(new RpcClient(s).call("mcp.list")).rejects.toThrow("local clients only");

    await new Promise((d) => setTimeout(d, 100));
    const files = readdirSync(dataDir, { recursive: true, withFileTypes: true }).filter((f) => f.isFile());
    const texts = files.map((f) => readFileSync(path.join(f.parentPath, f.name), "latin1"));
    expect(texts.some((t) => t.includes("mcp_approve"))).toBe(true);
    for (const t of texts) expect(t).not.toContain(KEY);
    expect(JSON.stringify(said)).not.toContain(KEY);
  } finally {
    await core.mcp.shutdown();
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
}, 30_000);
