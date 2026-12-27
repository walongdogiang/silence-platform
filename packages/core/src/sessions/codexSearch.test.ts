// Codex's web search (T-334) and a message's images (T-332) through the whole core: the real Codex adapter on a fake
// app-server, one per process it opens.
import { mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { RpcClient } from "../api/jsonrpc.js";
import { memoryPair } from "../api/transport.js";
import { CodexBackend } from "../backends/codex/index.js";
import { FakeServer } from "../backends/shared/fakeServer.testkit.js";
import { createCoreWithSessions } from "../core.js";
import { AuditLog } from "../store/audit.js";
import { ChatLog } from "../store/chatLog.js";

const tmp = (p: string) => mkdtempSync(path.join(os.tmpdir(), p));

function setup() {
  const dataDir = tmp("cs-data-");
  const home = tmp("cs-home-");
  const servers: FakeServer[] = [];
  const ctl: { resume?: () => unknown; start?: () => unknown; blind?: boolean } = {};
  const spawnFn = () => {
    const srv = new FakeServer();
    const n = servers.push(srv);
    srv.handlers.set("initialize", () => ({ userAgent: "codex/0.178.0" }));
    srv.handlers.set("model/list", () => ({ data: [{ id: "m", displayName: "M", isDefault: true, inputModalities: ctl.blind ? ["text"] : ["text", "image"] }] }));
    srv.handlers.set("thread/start", () => {
      ctl.start?.();
      return { thread: { id: `th${n}` }, model: "m" };
    });
    srv.handlers.set("thread/resume", async (p) => {
      await ctl.resume?.();
      return { thread: { id: p.threadId }, model: "m" };
    });
    srv.handlers.set("turn/start", () => ({ turn: { id: "tu" } }));
    return srv.proc();
  };
  const core = createCoreWithSessions({
    host: "test",
    dataDir,
    home,
    sessions: { backends: { codex: new CodexBackend({ spawnFn }) }, listExternal: async () => [], snapshot: async () => null, claudeDir: tmp("cs-claude-") },
  });
  const [a, b] = memoryPair();
  core.server.attach(a);
  const client = new RpcClient(b);
  let done = 0;
  client.onNotification((_m, p) => void ((p as { event?: { type?: string } }).event?.type === "done" && done++));
  const until = async (f: () => boolean) => {
    for (let i = 0; i < 1000 && !f(); i++) await new Promise((r) => setTimeout(r, 5));
    expect(f()).toBe(true);
  };
  const create = async (p: Record<string, unknown> = {}) => (await client.call<{ session_id: string }>("session.create", { workspace: tmp("cs-ws-"), backend: "codex", ...p })).session_id;
  /** One message; `during` runs while Codex works on it. Resolves with the server that got it. */
  const say = async (sid: string, text: string, during: (srv: FakeServer) => void = () => {}, more: Record<string, unknown> = {}) => {
    const before = done;
    const got = (s: FakeServer) => s.sent("turn/start").length;
    const total = servers.reduce((n, s) => n + got(s), 0);
    await client.call("session.prompt", { session_id: sid, text, cli: "codex", ...more });
    await until(() => servers.reduce((n, s) => n + got(s), 0) > total);
    const srv = servers.at(-1)!;
    during(srv);
    srv.notify("turn/completed", { turn: { id: "tu", status: "completed", items: [] } });
    await until(() => done > before);
    await core.sessions.settle();
    return srv;
  };
  const search = (srv: FakeServer) => srv.notify("item/completed", { item: { type: "webSearch", id: "w1", query: "node lts", action: { type: "search", query: "node lts", queries: ["node lts"] }, results: null } });
  const opened = (srv: FakeServer) => (srv.sent("thread/start")[0] ?? srv.sent("thread/resume")[0])!.params as { threadId?: string; config: Record<string, unknown> };
  const searches = (srv: FakeServer) => !("web_search" in opened(srv).config);
  const records = async (sid: string) => {
    await core.sessions.settle();
    return new ChatLog(dataDir).read(sid);
  };
  return { core, client, ctl, servers, home, create, say, search, opened, searches, records, dataDir };
}

describe("Codex web search in a chat (T-334)", () => {
  it("a search is in the chat and the audit log, and the chat is tainted", async () => {
    const t = setup();
    const sid = await t.create();
    const srv = await t.say(sid, "one", t.search);
    expect(t.searches(srv)).toBe(true);
    const recs = await t.records(sid);
    expect(recs).toContainEqual(expect.objectContaining({ type: "taint", turn: 1, source: "web_search" }));
    expect(recs).toContainEqual(expect.objectContaining({ type: "tool", name: "web_search", summary: expect.stringContaining("node lts"), ok: true }));
    expect((await new AuditLog(t.dataDir).query(sid)).find((e) => e.kind === "web_search")).toMatchObject({ detail: { cli: "codex", query: "node lts" } });
  });

  it("a search with a key in it leaves the key in no file (T-379.2)", async () => {
    const t = setup();
    const sid = await t.create();
    const query = "https://hooks.slack.com/services/" + "T0AAAAAAA/B0BBBBBBB/abcDEF123456";
    await t.say(sid, "one", (srv: FakeServer) => srv.notify("item/completed", { item: { type: "webSearch", id: "w1", query, action: { type: "search", query, queries: [query] }, results: null } }));
    expect(JSON.stringify(await t.records(sid))).not.toContain("abcDEF123456");
    const audit = await new AuditLog(t.dataDir).query(sid);
    expect(audit.find((e) => e.kind === "web_search")).toMatchObject({ detail: { cli: "codex", secret: true } });
    expect(JSON.stringify(audit)).not.toContain("abcDEF123456");
  });

  it("Ask and Plan open the same Codex session again without it, Agent with it", async () => {
    const t = setup();
    const sid = await t.create();
    expect(t.searches(await t.say(sid, "one"))).toBe(true);
    for (const [mode, on, processes] of [["ask", false, 2], ["plan", false, 2], ["agent", true, 3]] as const) {
      await t.client.call("session.set_mode", { session_id: sid, mode });
      const srv = await t.say(sid, mode);
      expect([mode, t.searches(srv), t.servers.length]).toEqual([mode, on, processes]);
      expect(t.opened(srv).threadId).toBe("th1");
    }
    expect(t.servers.slice(0, -1).every((s) => s.killed)).toBe(true);
  });

  it("Ask picked before the first message: a new session, as there is nothing to resume", async () => {
    const t = setup();
    const sid = await t.create();
    await t.client.call("session.set_mode", { session_id: sid, mode: "ask" });
    const srv = await t.say(sid, "one");
    expect(t.searches(srv)).toBe(false);
    expect(srv.sent("thread/resume")).toHaveLength(0);
  });

  it("Ask picked while Codex opens the session in Agent: a search stops the turn, the next turn has none", async () => {
    const t = setup();
    const sid = await t.create({ mode: "ask" });
    await t.say(sid, "one");
    await t.client.call("session.set_mode", { session_id: sid, mode: "agent" });
    t.ctl.resume = () => t.client.call("session.set_mode", { session_id: sid, mode: "ask" });
    const srv = await t.say(sid, "two", t.search);
    t.ctl.resume = undefined;
    expect(t.searches(srv)).toBe(true);
    expect(srv.sent("turn/interrupt")).toHaveLength(1);
    expect(t.searches(await t.say(sid, "three"))).toBe(false);
  });

  it("Agent picked while Codex opens the session in Plan: this turn is an Agent turn, the next one searches again", async () => {
    const t = setup();
    const sid = await t.create({ mode: "agent" });
    await t.say(sid, "one");
    await t.client.call("session.set_mode", { session_id: sid, mode: "plan" });
    t.ctl.resume = () => t.client.call("session.set_mode", { session_id: sid, mode: "agent" });
    const srv = await t.say(sid, "two");
    t.ctl.resume = undefined;
    expect(srv.sent("turn/start")[0]!.params).toMatchObject({ input: [{ type: "text", text: "two" }], sandboxPolicy: { type: "workspaceWrite" } });
    expect(t.searches(await t.say(sid, "three"))).toBe(true);
  });

  it("a session that cannot be opened again is replaced by one that gets the whole chat", async () => {
    const t = setup();
    const sid = await t.create();
    await t.say(sid, "the first question");
    await t.client.call("session.set_mode", { session_id: sid, mode: "ask" });
    t.ctl.resume = () => {
      throw new Error("no rollout found");
    };
    const srv = await t.say(sid, "two");
    expect(t.searches(srv)).toBe(false);
    expect(JSON.stringify(srv.sent("turn/start")[0]!.params)).toContain("the first question");
  });

  it("Codex that does not start for one message goes on with the old session at the next", async () => {
    const t = setup();
    const sid = await t.create();
    await t.say(sid, "one");
    await t.client.call("session.set_mode", { session_id: sid, mode: "ask" });
    t.ctl.resume = t.ctl.start = () => {
      throw new Error("no such program");
    };
    await expect(t.client.call("session.prompt", { session_id: sid, text: "two", cli: "codex" })).rejects.toThrow(/could not start/);
    t.ctl.resume = t.ctl.start = undefined;
    const srv = await t.say(sid, "three");
    expect([t.opened(srv).threadId, t.searches(srv)]).toEqual(["th1", false]);
  });

  it("an ask or deny rule on the web, or an unattended chat, keeps it off", async () => {
    for (const rule of [{ deny: ["WebSearch"] }, { ask: ["WebFetch(domain:x.dev)"] }, { deny: ["web_search"] }]) {
      const t = setup();
      writeFileSync(path.join(t.home, "permissions.yaml"), Object.entries(rule).map(([k, v]) => `${k}:\n  - "${v[0]}"\n`).join(""));
      expect(t.searches(await t.say(await t.create(), "one"))).toBe(false);
    }
    const t = setup();
    expect(t.searches(await t.say(await t.create({ unattended: true }), "one"))).toBe(false);
  });
});

describe("a message with images to Codex (T-332)", () => {
  const images = ["data:image/png;base64,QUJD"];

  it("reaches it", async () => {
    const t = setup();
    const srv = await t.say(await t.create(), "what is this?", undefined, { images });
    expect(srv.sent("turn/start")[0]!.params).toMatchObject({ input: [{ type: "image", url: "data:image/png;base64,QUJD" }, { type: "text" }] });
  });

  it("reaches it without a text too, never with a blank one (T-342)", async () => {
    const t = setup();
    const srv = await t.say(await t.create(), "", undefined, { images });
    expect(srv.sent("turn/start")[0]!.params).toMatchObject({ input: [{ type: "image" }, { type: "text", text: "[Image #1]" }] });
  });

  it("a model that cannot read them: refused with the reason, kept as never received", async () => {
    const t = setup();
    t.ctl.blind = true;
    const sid = await t.create();
    await expect(t.client.call("session.prompt", { session_id: sid, text: "what is this?", cli: "codex", images })).rejects.toThrow(/M cannot read images/);
    expect(t.servers.flatMap((s) => s.sent("turn/start"))).toEqual([]);
    expect(await t.records(sid)).toContainEqual(expect.objectContaining({ type: "user", text: "what is this?", images: 1, undelivered: true }));
  });
});
