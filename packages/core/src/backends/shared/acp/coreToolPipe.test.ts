// Core tool pipe (T-152.5): the local endpoint the agy MCP bridge talks to, and the bridge itself.
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import net from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import type { CoreTool } from "../../types.js";
import { CoreToolPipe, WAIT_TOOL } from "./coreToolPipe.js";
import { AGY_BRIDGE } from "../../agy/index.js";

const tick = (ms = 10) => new Promise((r) => setTimeout(r, ms));

function tools(log: Array<Record<string, unknown>>): CoreTool[] {
  return [
    {
      name: "browser_open",
      description: "Open a page",
      params: { url: { type: "string", description: "URL", required: true } },
      run: async (args) => {
        log.push(args);
        return { text: `opened ${String(args.url)}` };
      },
    },
    { name: "boom", description: "Throws", params: {}, run: async () => { throw new Error("bad"); } },
    { name: "browser_screenshot", description: "Shot", params: {}, run: async () => ({ text: "shot", images: [{ mimeType: "image/jpeg", data: "SU1H" }] }) },
  ];
}

/** A raw client speaking the pipe's NDJSON, as the bridge does. */
async function client(path: string) {
  const sock = net.connect(path);
  await new Promise<void>((resolve, reject) => {
    sock.once("connect", resolve);
    sock.once("error", reject);
  });
  sock.setEncoding("utf8");
  let buf = "";
  let closed = false;
  const waiting = new Map<number, (m: Record<string, unknown>) => void>();
  sock.on("data", (c: string) => {
    buf += c;
    let i;
    while ((i = buf.indexOf("\n")) >= 0) {
      const m = JSON.parse(buf.slice(0, i)) as Record<string, unknown>;
      buf = buf.slice(i + 1);
      waiting.get(m.id as number)?.(m);
    }
  });
  sock.on("close", () => (closed = true));
  sock.on("error", () => {});
  let n = 0;
  const send = (msg: Record<string, unknown>) =>
    new Promise<Record<string, unknown>>((resolve) => {
      const id = ++n;
      waiting.set(id, resolve);
      sock.write(`${JSON.stringify({ id, ...msg })}\n`);
    });
  return { send, sock, isClosed: () => closed };
}

let open: CoreToolPipe[] = [];
async function pipeWith(t: CoreTool[], waitMs?: number) {
  const p = new CoreToolPipe(t, waitMs);
  open.push(p);
  await p.listen();
  return p;
}
afterEach(() => {
  for (const p of open) p.close();
  open = [];
});

describe("CoreToolPipe", () => {
  it("is a named pipe on Windows or a socket file, never a network port", async () => {
    const p = await pipeWith(tools([]));
    if (process.platform === "win32") expect(p.path).toMatch(/^\\\\\.\\pipe\\silence-agy-[0-9a-f]{24}$/);
    else expect(existsSync(p.path)).toBe(true);
    expect(p.path).not.toMatch(/:\d+$/);
  });

  it("a wrong token closes the connection without an answer", async () => {
    const p = await pipeWith(tools([]));
    const c = await client(p.path);
    c.sock.write(`${JSON.stringify({ id: 1, token: "nope", op: "list" })}\n`);
    await tick(50);
    expect(c.isClosed()).toBe(true);
  });

  it("lists the core tools and core_wait, open to agy's own extra keys", async () => {
    const p = await pipeWith(tools([]));
    const c = await client(p.path);
    const r = (await c.send({ token: p.token, op: "list" })).result as { tools: Array<{ name: string; inputSchema: Record<string, unknown> }> };
    expect(r.tools.map((t) => t.name)).toEqual(["browser_open", "boom", "browser_screenshot", WAIT_TOOL]);
    expect(r.tools[0]!.inputSchema).toMatchObject({ type: "object", required: ["url"], additionalProperties: true });
  });

  it("runs a call only against a ticket, once, with the approved arguments", async () => {
    const log: Array<Record<string, unknown>> = [];
    const p = await pipeWith(tools(log));
    expect(await p.call("browser_open", { url: "http://localhost:3000" })).toMatchObject({ isError: true, text: expect.stringMatching(/not approved/) });
    // agy's permission request carries `toolSummary`; the bridge's call does not
    p.ticket("browser_open", { url: "http://localhost:3000", toolSummary: "Open app" }, { allow: true });
    expect(await p.call("browser_open", { url: "http://localhost:4000" })).toMatchObject({ isError: true, text: expect.stringMatching(/not approved/) });
    expect(await p.call("browser_open", { url: "http://localhost:3000" })).toEqual({ text: "opened http://localhost:3000" });
    expect(await p.call("browser_open", { url: "http://localhost:3000" })).toMatchObject({ isError: true });
    expect(log).toEqual([{ url: "http://localhost:3000" }]);
  });

  it("a denied ticket answers with the reason and runs nothing", async () => {
    const log: Array<Record<string, unknown>> = [];
    const p = await pipeWith(tools(log));
    p.ticket("browser_open", { url: "http://localhost:3000" }, { allow: false, reason: "Ask mode" });
    expect(await p.call("browser_open", { url: "http://localhost:3000" })).toEqual({ text: "denied by 5ilence: Ask mode", isError: true });
    expect(log).toEqual([]);
  });

  describe("identical calls in one turn (T-263)", () => {
    const URL = { url: "http://localhost:3000" };
    const ALLOW = { allow: true } as const;
    const DENY = { allow: false, reason: "you declined it" } as const;
    const RAN = { text: "opened http://localhost:3000" };
    const DENIED = { text: "denied by 5ilence: you declined it", isError: true };
    /** The answers to `calls` identical calls after these decisions, and how many of them ran. */
    async function answers(decisions: Array<typeof ALLOW | typeof DENY>, calls: number) {
      const log: Array<Record<string, unknown>> = [];
      const p = await pipeWith(tools(log));
      for (const d of decisions) p.ticket("browser_open", URL, d);
      const got = [];
      for (let i = 0; i < calls; i++) got.push(await p.call("browser_open", URL));
      return { got, runs: log.length };
    }

    it("a refusal takes back an approval agy never used: the refused call gets the reason and runs nothing", async () => {
      expect(await answers([ALLOW, DENY], 1)).toEqual({ got: [DENIED], runs: 0 });
      // Two calls in flight, one of them refused: which is which cannot be told, so neither runs.
      expect(await answers([ALLOW, ALLOW, DENY], 3)).toEqual({ got: [DENIED, DENIED, DENIED], runs: 0 });
    });

    it("two identical approved calls both run, once each", async () => {
      const r = await answers([ALLOW, ALLOW], 3);
      expect(r).toMatchObject({ got: [RAN, RAN, { isError: true, text: expect.stringMatching(/not approved/) }], runs: 2 });
    });

    it("an approval after an unused refusal runs, and only once", async () => {
      expect(await answers([DENY, ALLOW], 2)).toEqual({ got: [RAN, DENIED], runs: 1 });
      expect(await answers([ALLOW, DENY, ALLOW], 2)).toEqual({ got: [RAN, DENIED], runs: 1 });
    });

    it("a refusal leaves approvals of other arguments and other tools alone", async () => {
      const log: Array<Record<string, unknown>> = [];
      const p = await pipeWith(tools(log));
      p.ticket("browser_open", { url: "http://localhost:4000" }, ALLOW);
      p.ticket("browser_screenshot", {}, ALLOW);
      p.ticket("browser_open", URL, DENY);
      expect(await p.call("browser_open", { url: "http://localhost:4000" })).toEqual({ text: "opened http://localhost:4000" });
      expect(await p.call("browser_screenshot", {})).toMatchObject({ text: "shot" });
      expect(await p.call("browser_open", URL)).toEqual(DENIED);
    });
  });

  it("a throwing tool is an error answer; unknown tools are refused", async () => {
    const p = await pipeWith(tools([]));
    p.ticket("boom", {}, { allow: true });
    expect(await p.call("boom", {})).toEqual({ text: "boom failed: bad", isError: true });
    expect(await p.call("nope", {})).toMatchObject({ isError: true });
    expect(p.has("browser_open") && p.has(WAIT_TOOL) && !p.has("nope")).toBe(true);
  });

  it("a slow call is parked behind core_wait until it ends, images and all", async () => {
    let finish: () => void = () => {};
    let runs = 0;
    const done = { text: "done", images: [{ mimeType: "image/jpeg", data: "SU1H" }] };
    const slow: CoreTool = { name: "slow", description: "Slow", params: {}, run: () => (runs++, new Promise((r) => (finish = () => r(done)))) };
    const p = await pipeWith([slow], 20);
    p.ticket("slow", {}, { allow: true });
    const first = await p.call("slow", {});
    expect(first.isError).toBeUndefined();
    expect(first.text).toMatch(/still running/);
    expect(first.text).toContain(WAIT_TOOL);
    const id = /id ([0-9a-f]+)/.exec(first.text)![1]!;
    expect((await p.call(WAIT_TOOL, { id })).text).toMatch(/still running/);
    const third = p.call(WAIT_TOOL, { id });
    finish();
    expect(await third).toEqual(done);
    expect(await p.call(WAIT_TOOL, { id })).toMatchObject({ isError: true });
    expect(runs).toBe(1);
  });

  it("a new prompt drops unused tickets but keeps a call that is still running", async () => {
    let finish: () => void = () => {};
    const slow: CoreTool = { name: "slow", description: "Slow", params: {}, run: () => new Promise((r) => (finish = () => r({ text: "done" }))) };
    const p = await pipeWith([slow], 20);
    p.ticket("slow", {}, { allow: true });
    p.ticket("slow", {}, { allow: true });
    const id = /id ([0-9a-f]+)/.exec((await p.call("slow", {})).text)![1]!;
    p.dropTickets();
    expect(await p.call("slow", {})).toMatchObject({ isError: true, text: expect.stringMatching(/not approved/) });
    finish();
    expect(await p.call(WAIT_TOOL, { id })).toEqual({ text: "done" });
  });

  it("the end of a turn drops unused tickets; close removes the endpoint", async () => {
    const p = await pipeWith(tools([]));
    p.ticket("browser_open", { url: "http://localhost:3000" }, { allow: true });
    p.clear();
    expect(await p.call("browser_open", { url: "http://localhost:3000" })).toMatchObject({ isError: true });
    const path = p.path;
    p.close();
    await tick(20);
    await expect(client(path)).rejects.toThrow();
  });
});

describe("agy MCP bridge", () => {
  it("serves MCP on stdio and forwards to the core pipe (run as Node)", async () => {
    const log: Array<Record<string, unknown>> = [];
    const p = await pipeWith(tools(log));
    p.ticket("browser_open", { url: "http://localhost:3000" }, { allow: true });
    const child = spawn(process.execPath, [AGY_BRIDGE], {
      env: { ...process.env, ELECTRON_RUN_AS_NODE: "1", SILENCE_CORE_PIPE: p.path, SILENCE_CORE_TOKEN: p.token },
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
    });
    const replies = new Map<number, Record<string, unknown>>();
    let buf = "";
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (c: string) => {
      buf += c;
      let i;
      while ((i = buf.indexOf("\n")) >= 0) {
        const m = JSON.parse(buf.slice(0, i)) as Record<string, unknown>;
        buf = buf.slice(i + 1);
        replies.set(m.id as number, m);
      }
    });
    const rpc = async (id: number, method: string, params: Record<string, unknown> = {}) => {
      child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
      for (let i = 0; i < 300 && !replies.has(id); i++) await tick(10);
      return replies.get(id);
    };
    try {
      expect(await rpc(1, "initialize", { protocolVersion: "2025-06-18" })).toMatchObject({ result: { capabilities: { tools: {} } } });
      const list = (await rpc(2, "tools/list"))?.result as { tools: Array<{ name: string }> };
      expect(list.tools.map((t) => t.name)).toEqual(["browser_open", "boom", "browser_screenshot", WAIT_TOOL]);
      // Images from the core become MCP image blocks after the text (T-152.4).
      p.ticket("browser_screenshot", {}, { allow: true });
      expect((await rpc(5, "tools/call", { name: "browser_screenshot", arguments: {} }))?.result).toEqual({
        content: [
          { type: "text", text: "shot" },
          { type: "image", data: "SU1H", mimeType: "image/jpeg" },
        ],
      });
      expect(await rpc(3, "tools/call", { name: "browser_open", arguments: { url: "http://localhost:3000" } })).toMatchObject({ result: { content: [{ type: "text", text: "opened http://localhost:3000" }] } });
      expect(await rpc(4, "tools/call", { name: "browser_open", arguments: { url: "http://localhost:3000" } })).toMatchObject({ result: { isError: true } });
      expect(log).toHaveLength(1);
    } finally {
      child.kill();
    }
  });
});
