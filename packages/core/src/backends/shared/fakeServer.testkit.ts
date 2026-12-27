// Test kit: an in-memory JSON-RPC CLI (`codex app-server`, `agy acp`; no process, no model, no quota). Tests script how it
// answers client requests and push notifications / server requests at the adapter.
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import type { RpcProcess } from "./jsonRpc.js";

type Msg = Record<string, unknown>;

export class FakeServer {
  readonly stdin = new PassThrough();
  readonly stdout = new PassThrough();
  readonly stderr = new PassThrough();
  private readonly ev = new EventEmitter();
  /** Every message the client sent, in order. */
  readonly received: Msg[] = [];
  /** Answers to client requests by method (default: `{}`); a throw becomes a JSON-RPC error. */
  readonly handlers = new Map<string, (params: Msg) => unknown>();
  killed = false;
  private nextId = 1000;
  private readonly waiting = new Map<number, (m: Msg) => void>();
  private buf = "";

  constructor() {
    this.stdin.on("data", (c: Buffer) => {
      this.buf += c.toString("utf8");
      let i: number;
      while ((i = this.buf.indexOf("\n")) >= 0) {
        const line = this.buf.slice(0, i);
        this.buf = this.buf.slice(i + 1);
        if (line.trim()) this.onClient(JSON.parse(line) as Msg);
      }
    });
  }

  /** The `RpcProcess` view the adapter gets. */
  proc(): RpcProcess {
    const self = this;
    return {
      stdin: this.stdin,
      stdout: this.stdout,
      stderr: this.stderr,
      on(event: string, cb: (...a: never[]) => void) {
        self.ev.on(event, cb as never);
        return this;
      },
      kill() {
        self.killed = true;
        self.ev.emit("exit", null);
      },
    } as RpcProcess;
  }

  private onClient(m: Msg): void {
    this.received.push(m);
    if (m.id !== undefined && m.method) {
      const h = this.handlers.get(String(m.method));
      try {
        const result = h ? h((m.params ?? {}) as Msg) : {};
        Promise.resolve(result).then(
          (r) => this.send({ jsonrpc: "2.0", id: m.id, result: r ?? {} }),
          (e: Error) => this.send({ jsonrpc: "2.0", id: m.id, error: { code: -32000, message: e.message } }),
        );
      } catch (e) {
        this.send({ jsonrpc: "2.0", id: m.id, error: { code: -32000, message: (e as Error).message } });
      }
      return;
    }
    if (m.id === undefined && m.method) return void this.handlers.get(String(m.method))?.((m.params ?? {}) as Msg);
    if (m.id !== undefined && !m.method) {
      const w = this.waiting.get(m.id as number);
      if (w) {
        this.waiting.delete(m.id as number);
        w(m);
      }
    }
  }

  send(m: Msg): void {
    this.stdout.write(`${JSON.stringify(m)}\n`);
  }

  /** Several messages in one piece, as a program that writes fast sends them. */
  sendTogether(all: Msg[]): void {
    this.stdout.write(all.map((m) => `${JSON.stringify(m)}\n`).join(""));
  }

  notify(method: string, params: Msg): void {
    this.send({ jsonrpc: "2.0", method, params });
  }

  /** Send a server → client request; resolves with the client's whole reply (`result` or `error`). */
  request(method: string, params: Msg): Promise<Msg> {
    const id = this.nextId++;
    return new Promise((resolve) => {
      this.waiting.set(id, resolve);
      this.send({ jsonrpc: "2.0", id, method, params });
    });
  }

  exit(code: number | null = 1): void {
    this.ev.emit("exit", code);
  }

  /** Requests the client sent with this method. */
  sent(method: string): Msg[] {
    return this.received.filter((m) => m.method === method);
  }

  /** Resolves when the client has sent `method` (polls the record; tests only). */
  async waitSent(method: string, count = 1): Promise<Msg> {
    for (let i = 0; i < 400; i++) {
      const s = this.sent(method);
      if (s.length >= count) return s[count - 1]!;
      await new Promise((r) => setTimeout(r, 5));
    }
    throw new Error(`client never sent ${method}`);
  }
}
