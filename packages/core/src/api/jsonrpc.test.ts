import { describe, expect, it } from "vitest";
import { ErrorCodes, RpcClient, RpcFailure, RpcServer } from "./jsonrpc.js";
import { memoryPair, portTransport, type PortLike } from "./transport.js";
import { createCore } from "../core.js";

function connect(server: RpcServer) {
  const [serverSide, clientSide] = memoryPair();
  const ctx = server.attach(serverSide);
  return { client: new RpcClient(clientSide), ctx };
}

describe("RpcServer / RpcClient", () => {
  it("answers a request", async () => {
    const s = new RpcServer().register("add", (p) => {
      const { a, b } = p as { a: number; b: number };
      return a + b;
    });
    const { client } = connect(s);
    await expect(client.call("add", { a: 2, b: 3 })).resolves.toBe(5);
  });

  it("returns method-not-found as a rejected call with the code", async () => {
    const { client } = connect(new RpcServer());
    await expect(client.call("nope")).rejects.toMatchObject({ code: ErrorCodes.MethodNotFound });
  });

  it("maps RpcFailure to its code and other errors to Internal", async () => {
    const s = new RpcServer()
      .register("bad", () => {
        throw new RpcFailure(ErrorCodes.InvalidParams, "x is required");
      })
      .register("boom", async () => {
        throw new Error("kaput");
      });
    const { client } = connect(s);
    await expect(client.call("bad")).rejects.toMatchObject({ code: ErrorCodes.InvalidParams, message: "x is required" });
    await expect(client.call("boom")).rejects.toMatchObject({ code: ErrorCodes.Internal, message: "kaput" });
  });

  it("delivers notifications pushed by a handler", async () => {
    const s = new RpcServer().register("start", (_p, ctx) => {
      ctx.notify("session.event", { type: "text.delta", text: "hi" });
      return "ok";
    });
    const { client } = connect(s);
    const got: Array<[string, unknown]> = [];
    client.onNotification((m, p) => got.push([m, p]));
    await client.call("start");
    await new Promise((r) => setTimeout(r, 0));
    expect(got).toEqual([["session.event", { type: "text.delta", text: "hi" }]]);
  });

  it("rejects duplicate registration", () => {
    const s = new RpcServer().register("a", () => 1);
    expect(() => s.register("a", () => 2)).toThrow(/already registered/);
  });

  it("answers invalid requests and ignores client notifications", async () => {
    const s = new RpcServer();
    const ctx = { notify: () => {} };
    await expect(s.dispatch({ foo: 1 }, ctx)).resolves.toMatchObject({ error: { code: ErrorCodes.InvalidRequest } });
    await expect(s.dispatch({ jsonrpc: "2.0", method: "x" }, ctx)).resolves.toBeNull();
  });

  it("a client attached with an allow-list cannot call other methods; its origin reaches handlers (T-014)", async () => {
    const seen: Array<string | undefined> = [];
    const s = new RpcServer()
      .register("ok", (_p, ctx) => {
        seen.push(ctx.origin);
        return 1;
      })
      .register("secret", () => 2);
    const [serverSide, clientSide] = memoryPair();
    s.attach(serverSide, { origin: "remote", allow: new Set(["ok"]) });
    const client = new RpcClient(clientSide);
    await expect(client.call("ok")).resolves.toBe(1);
    await expect(client.call("secret")).rejects.toMatchObject({ code: ErrorCodes.NotAllowedRemotely });
    await connect(s).client.call("ok");
    expect(seen).toEqual(["remote", "local"]);
  });

  it("a response that cannot be sent does not become an unhandled rejection", async () => {
    const s = new RpcServer().register("ok", () => 1);
    let deliver: ((m: unknown) => void) | undefined;
    s.attach({
      send: () => {
        throw new Error("socket closed");
      },
      onMessage: (cb) => void (deliver = cb),
    });
    deliver!({ jsonrpc: "2.0", id: 1, method: "ok" });
    await new Promise((r) => setTimeout(r, 10));
  });
});

describe("portTransport", () => {
  it("unwraps Electron-style { data } events and passes plain ones through", () => {
    const listeners: Array<(e: unknown) => void> = [];
    const sent: unknown[] = [];
    const port: PortLike = {
      postMessage: (m) => sent.push(m),
      on: (ev: string, cb: (e: unknown) => void) => {
        if (ev === "message") listeners.push(cb);
        return undefined;
      },
      start: () => {},
    };
    const t = portTransport(port);
    const got: unknown[] = [];
    t.onMessage((m) => got.push(m));
    listeners[0]!({ data: { jsonrpc: "2.0", id: 1, method: "a" } });
    listeners[0]!({ jsonrpc: "2.0", id: 2, method: "b" });
    expect(got).toEqual([
      { jsonrpc: "2.0", id: 1, method: "a" },
      { jsonrpc: "2.0", id: 2, method: "b" },
    ]);
    t.send({ jsonrpc: "2.0", id: 1, result: null });
    expect(sent).toHaveLength(1);
  });
});

describe("createCore", () => {
  it("serves ping and info", async () => {
    const { client } = connect(createCore({ host: "test" }));
    await expect(client.call("core.ping")).resolves.toBe("pong");
    const info = await client.call<{ host: string; methods: string[] }>("core.info");
    expect(info.host).toBe("test");
    expect(info.methods).toEqual(["accounts.add", "accounts.add_cancel", "accounts.best", "accounts.list", "accounts.remove", "accounts.rename", "accounts.switch", "accounts.verify", "accounts.verify_check", "accounts.verify_continue", "accounts.verify_link", "ai.accept", "ai.add", "ai.check", "ai.check_cancel", "ai.limits", "ai.list", "ai.remove", "core.data_dir", "core.info", "core.ping", "core.set_auto_continue", "core.set_limit", "core.stop_all", "fs.git_status", "fs.list", "fs.read", "fs.read_image", "fs.tree", "fs.unwatch", "fs.watch", "job.branch", "job.check", "job.diff", "job.discard", "job.get", "job.list", "job.projects", "job.push", "job.push_check", "job.resume", "job.start", "job.stop", "lesson.apply", "lesson.propose", "mcp.approve", "mcp.check", "mcp.check_cancel", "mcp.list", "mcp.remove", "mcp.reset", "mcp.revoke", "mcp.save", "mcp.set_enabled", "mcp.tools", "metrics.summary", "models.list", "permissions.rules", "phone.set", "phone.settings", "pr.attach", "pr.detach", "pr.list", "pr.refresh", "profile.status", "push.status", "push.subscribe", "push.test", "push.unsubscribe", "remote.answer", "remote.set", "remote.status", "repo_config.approve", "repo_config.review", "review.feedback", "review.stats", "role.list", "role.set", "sandbox.cancel", "sandbox.check", "sandbox.install", "sandbox.setup", "sandbox.sign_in", "session.abort", "session.answer", "session.archive", "session.changed_file", "session.changes", "session.child", "session.close", "session.compact", "session.context", "session.create", "session.cut_off", "session.delete", "session.external", "session.external_messages", "session.folder", "session.fork", "session.go_on_with", "session.halt", "session.history", "session.limit_cancel", "session.list", "session.new", "session.output_path", "session.overview", "session.pending", "session.permission", "session.pick_taken", "session.prompt", "session.prune", "session.rename", "session.rewind", "session.rewind_preview", "session.rewind_state", "session.rewind_undo", "session.running", "session.search", "session.set_account", "session.set_mode", "session.set_permission", "session.states", "session.stop_background", "session.stop_child", "session.summarize", "session.sync", "session.title", "session.turn_defaults", "session.turn_diff", "session.waiting_remove", "session.waiting_send", "terminal.resize", "terminal.run", "terminal.run_report", "terminal.run_stop", "terminal.runs", "terminal.start", "terminal.write", "worktree.discard", "worktree.merge", "worktree.status"]);
  });
});
