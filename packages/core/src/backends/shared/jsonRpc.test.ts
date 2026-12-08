import { describe, expect, it } from "vitest";
import { FakeServer } from "./fakeServer.testkit.js";
import { METHOD_NOT_FOUND, RpcError, RpcPeer } from "./jsonRpc.js";

function peer(srv: FakeServer, onRequest: (m: string, p: unknown) => Promise<unknown> = async () => ({})) {
  const notes: Array<{ method: string; params: unknown }> = [];
  const exits: string[] = [];
  const p = new RpcPeer(srv.proc(), { onRequest, onNotify: (method, params) => notes.push({ method, params }), onExit: (r) => exits.push(r) });
  return { p, notes, exits };
}

describe("codex RpcPeer", () => {
  it("matches responses to requests and surfaces errors", async () => {
    const srv = new FakeServer();
    srv.handlers.set("ok", (params) => ({ echo: params.x }));
    srv.handlers.set("bad", () => {
      throw new Error("nope");
    });
    const { p } = peer(srv);
    await expect(p.request("ok", { x: 1 })).resolves.toEqual({ echo: 1 });
    await expect(p.request("bad")).rejects.toBeInstanceOf(RpcError);
  });

  it("delivers notifications and answers server requests, errors included", async () => {
    const srv = new FakeServer();
    const { notes } = peer(srv, async (m) => {
      if (m === "known") return { decision: "decline" };
      throw new RpcError(METHOD_NOT_FOUND, `unhandled ${m}`);
    });
    srv.notify("turn/started", { a: 1 });
    expect(await srv.request("known", {})).toMatchObject({ result: { decision: "decline" } });
    expect(await srv.request("other", {})).toMatchObject({ error: { code: METHOD_NOT_FOUND } });
    expect(notes).toEqual([{ method: "turn/started", params: { a: 1 } }]);
  });

  it("rejects pending requests when the process exits, and refuses new ones", async () => {
    const srv = new FakeServer();
    srv.handlers.set("slow", () => new Promise(() => {}));
    const { p, exits } = peer(srv);
    const pending = p.request("slow");
    srv.stderr.write("boom\n");
    await new Promise((r) => setTimeout(r, 5));
    srv.exit(3);
    await expect(pending).rejects.toThrow(/exited with code 3: boom/);
    await expect(p.request("again")).rejects.toThrow(/not running/);
    expect(exits).toHaveLength(1);
  });

  it("an answer decided after the process exited is not written (T-107)", async () => {
    const srv = new FakeServer();
    let decide!: (v: unknown) => void;
    peer(srv, () => new Promise((r) => (decide = r)));
    void srv.request("item/commandExecution/requestApproval", {});
    await new Promise((r) => setTimeout(r, 5));
    srv.exit(1);
    decide({ decision: "accept" });
    await new Promise((r) => setTimeout(r, 5));
    expect(srv.received.filter((m) => m.id !== undefined && !m.method)).toEqual([]);
  });

  it("skips non-JSON lines and splits chunks on newlines", async () => {
    const srv = new FakeServer();
    const { notes } = peer(srv);
    srv.stdout.write("log noise\n{\"jsonrpc\":\"2.0\",\"method\":\"a\",");
    srv.stdout.write("\"params\":{}}\n");
    await new Promise((r) => setTimeout(r, 5));
    expect(notes.map((n) => n.method)).toEqual(["a"]);
  });
});
