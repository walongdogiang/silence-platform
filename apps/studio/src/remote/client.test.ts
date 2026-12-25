import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ASK_MS, LOST, PONG_MS, RemoteClient, RpcError } from "./client";

/** A socket a test plays the other end of. */
class FakeSocket {
  static all: FakeSocket[] = [];
  readyState = 0;
  sent: Array<{ id: number; method: string }> = [];
  onopen: (() => void) | null = null;
  onclose: (() => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  /** Answers to `core.ping` come by themselves. */
  alive = true;
  constructor() {
    FakeSocket.all.push(this);
  }
  open() {
    this.readyState = 1;
    this.onopen?.();
  }
  send(raw: string) {
    const m = JSON.parse(raw) as { id: number; method: string };
    this.sent.push(m);
    if (m.method === "core.ping" && this.alive) this.answer(m.id, "pong");
  }
  answer(id: number, result: unknown) {
    this.onmessage?.({ data: JSON.stringify({ jsonrpc: "2.0", id, result }) });
  }
  /** Like a real one whose peer is gone: no `onclose` for a long time. */
  close() {
    this.readyState = 2;
  }
}
const last = () => FakeSocket.all.at(-1)!;

function start() {
  const client = new RemoteClient({ url: "ws://x", key: "k", mayConnect: async () => true, WebSocketImpl: FakeSocket as unknown as typeof WebSocket });
  client.connect();
  last().open();
  return client;
}
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);

beforeEach(() => {
  vi.useFakeTimers();
  FakeSocket.all = [];
});
afterEach(() => vi.useRealTimers());

describe("a connection that dies without a word (T-280.7)", () => {
  it("ends every call that waits, and connects anew", async () => {
    const client = start();
    const dead = last();
    dead.alive = false;
    const errors: unknown[] = [];
    void client.call("job.start").catch((e) => errors.push(e));
    void client.call("job.get").catch((e) => errors.push(e));
    await pass(ASK_MS + PONG_MS[0]! + 1);
    expect(errors).toHaveLength(2);
    for (const e of errors) expect(e).toMatchObject({ code: LOST });
    expect(FakeSocket.all).toHaveLength(2);
    last().open();
    expect(client.state).toBe("open");
    // What the old one still had to say reaches nobody.
    const heard: unknown[] = [];
    client.onNotification((m) => heard.push(m));
    dead.onmessage?.({ data: JSON.stringify({ jsonrpc: "2.0", method: "session.event", params: {} }) });
    dead.onclose?.();
    expect(heard).toEqual([]);
    expect(client.state).toBe("open");
    client.close();
  });

  it("lets a slow call take its time, and notices when the line dies later", async () => {
    const client = start();
    let ended: unknown;
    void client.call("job.start").catch((e) => (ended = e));
    await pass(5 * ASK_MS);
    expect(ended).toBeUndefined();
    expect(last().sent.filter((m) => m.method === "core.ping").length).toBeGreaterThanOrEqual(4);
    last().alive = false;
    await pass(ASK_MS + PONG_MS[0]! + 1);
    expect(ended).toBeInstanceOf(RpcError);
    client.close();
  });

  it("does not cut a slow line again and again", async () => {
    const client = start();
    // The history needs 30 seconds, and the answer to the question waits behind it.
    const ask = async (): Promise<unknown> => {
      const s = last();
      s.alive = false;
      const answer = client.call("session.history").catch((e: unknown) => e);
      const { id } = s.sent.at(-1)!;
      const timer = setTimeout(() => s.answer(id, { records: [] }), 30_000);
      let got: unknown;
      void answer.then((x) => (got = x));
      for (let i = 0; i < 40 && got === undefined; i++) await pass(1000);
      clearTimeout(timer);
      return got;
    };
    const tries: unknown[] = [];
    for (let i = 0; i < 3; i++) {
      tries.push(await ask());
      if (last().readyState === 0) last().open();
    }
    expect(tries.at(-1), "arrived in the end").toEqual({ records: [] });
    client.close();
  });

  it("asks when the page wakes", async () => {
    const client = start();
    last().alive = false;
    client.wake();
    await pass(PONG_MS[0]! + 1);
    expect(FakeSocket.all).toHaveLength(2);
    last().open();
    client.wake();
    await pass(PONG_MS[1]! + 1);
    expect(FakeSocket.all, "this one answers").toHaveLength(2);
    client.close();
  });

  it("a line that fails never ends the pairing; the core's own no does", async () => {
    const said: Array<boolean | Error> = [new Error("no network"), true, new Error("502"), false];
    const client = new RemoteClient({
      url: "ws://x",
      key: "k",
      mayConnect: async () => {
        const a = said.shift()!;
        if (a instanceof Error) throw a;
        return a;
      },
      WebSocketImpl: FakeSocket as unknown as typeof WebSocket,
    });
    client.connect();
    for (let i = 1; i <= 3; i++) {
      last().onclose?.();
      await pass(0);
      expect(client.state).toBe("closed");
      await pass(10_000);
      expect(FakeSocket.all).toHaveLength(i + 1);
    }
    last().onclose?.();
    await pass(0);
    expect(client.state).toBe("unauthorized");
    await pass(60_000);
    expect(FakeSocket.all, "not tried again").toHaveLength(4);
  });

  it("an answer that comes after the page woke and connected anew changes nothing", async () => {
    for (const may of [true, false]) {
      let answer: (may: boolean) => void = () => undefined;
      const client = new RemoteClient({ url: "ws://x", key: "k", mayConnect: () => new Promise((r) => (answer = r)), WebSocketImpl: FakeSocket as unknown as typeof WebSocket });
      client.connect();
      last().onclose?.();
      client.wake();
      last().open();
      answer(may);
      await pass(60_000);
      expect(client.state).toBe("open");
      client.close();
    }
  });

  it("gives the core's word for a refusal", async () => {
    const client = start();
    const p = client.call("job.start").catch((e: unknown) => e);
    const s = last();
    s.onmessage?.({ data: JSON.stringify({ jsonrpc: "2.0", id: s.sent.at(-1)!.id, error: { code: -32600, message: "m", data: { code: "busy" } } }) });
    expect(await p).toMatchObject({ code: -32600, reason: "busy" });
    client.close();
  });
});
