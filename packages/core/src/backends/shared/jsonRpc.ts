// Minimal JSON-RPC 2.0 peer over a child process's stdio, one JSON message per line (NDJSON), shared
// by the adapters whose CLI speaks it: `codex app-server` and `agy acp` (docs/adapters/). Requests from the server go to
// `onRequest`; a handler that throws answers with a JSON-RPC error, never with a made-up result.

/** The parts of a child process the peer uses (a fake in tests). */
export interface RpcProcess {
  stdin: NodeJS.WritableStream;
  stdout: NodeJS.ReadableStream;
  stderr?: NodeJS.ReadableStream | null;
  on(event: "exit", cb: (code: number | null) => void): unknown;
  on(event: "error", cb: (err: Error) => void): unknown;
  kill(): unknown;
}

export class RpcError extends Error {
  constructor(
    readonly code: number,
    message: string,
    readonly data?: unknown,
  ) {
    super(message);
  }
}

/** JSON-RPC "method not found": the answer to a server request the adapter does not handle. */
export const METHOD_NOT_FOUND = -32601;

export interface RpcHandlers {
  onRequest(method: string, params: unknown): Promise<unknown>;
  onNotify(method: string, params: unknown): void;
  /** The process ended (or could not start); every pending request was rejected first. */
  onExit(reason: string): void;
}

interface Pending {
  resolve: (v: unknown) => void;
  reject: (e: Error) => void;
}

export class RpcPeer {
  private nextId = 1;
  private readonly pending = new Map<number, Pending>();
  private buf = "";
  private stderrTail = "";
  private ended = false;

  constructor(
    private readonly proc: RpcProcess,
    private readonly h: RpcHandlers,
    /** Process name in error messages (the agy adapter reuses this peer, T-103.3). */
    private readonly label = "codex app-server",
  ) {
    proc.stdout.on("data", (chunk: Buffer | string) => this.onData(String(chunk)));
    proc.stderr?.on("data", (chunk: Buffer | string) => {
      this.stderrTail = (this.stderrTail + String(chunk)).slice(-2000);
    });
    proc.on("exit", (code) => this.end(`exited with code ${code ?? "?"}${this.stderrTail ? `: ${this.stderrTail.trim().slice(-600)}` : ""}`));
    proc.on("error", (e) => this.end(e.message));
  }

  request<T = unknown>(method: string, params?: unknown): Promise<T> {
    if (this.ended) return Promise.reject(new Error(`${this.label} is not running (${method})`));
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject });
      this.write({ jsonrpc: "2.0", id, method, ...(params === undefined ? {} : { params }) });
    });
  }

  notify(method: string, params?: unknown): void {
    if (!this.ended) this.write({ jsonrpc: "2.0", method, ...(params === undefined ? {} : { params }) });
  }

  close(): void {
    this.end("closed");
    try {
      this.proc.stdin.end();
    } catch {
      /* already closed */
    }
    try {
      this.proc.kill();
    } catch {
      /* already gone */
    }
  }

  private write(msg: unknown): void {
    try {
      this.proc.stdin.write(`${JSON.stringify(msg)}\n`);
    } catch (e) {
      this.end(e instanceof Error ? e.message : String(e));
    }
  }

  private onData(text: string): void {
    this.buf += text;
    let i: number;
    while ((i = this.buf.indexOf("\n")) >= 0) {
      const line = this.buf.slice(0, i).trim();
      this.buf = this.buf.slice(i + 1);
      if (!line) continue;
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(line) as Record<string, unknown>;
      } catch {
        continue; // not a protocol line (log noise): ignored
      }
      this.onMessage(msg);
    }
  }

  private onMessage(msg: Record<string, unknown>): void {
    const id = msg.id;
    const method = typeof msg.method === "string" ? msg.method : undefined;
    if (id !== undefined && id !== null && method) {
      void this.answer(id, method, msg.params);
      return;
    }
    if (id !== undefined && id !== null) {
      const p = this.pending.get(id as number);
      if (!p) return;
      this.pending.delete(id as number);
      const err = msg.error as { code?: number; message?: string; data?: unknown } | undefined;
      if (err) p.reject(new RpcError(err.code ?? -32000, err.message ?? "error", err.data));
      else p.resolve(msg.result);
      return;
    }
    if (method) {
      try {
        this.h.onNotify(method, msg.params);
      } catch {
        /* a listener error must not break the stream */
      }
    }
  }

  private async answer(id: unknown, method: string, params: unknown): Promise<void> {
    try {
      const result = await this.h.onRequest(method, params);
      // Decided after the process ended (an approval card answered late, T-107): nobody to tell.
      if (!this.ended) this.write({ jsonrpc: "2.0", id, result });
    } catch (e) {
      const code = e instanceof RpcError ? e.code : -32000;
      if (!this.ended) this.write({ jsonrpc: "2.0", id, error: { code, message: e instanceof Error ? e.message : String(e) } });
    }
  }

  private end(reason: string): void {
    if (this.ended) return;
    this.ended = true;
    const err = new Error(`${this.label} ${reason}`);
    for (const p of this.pending.values()) p.reject(err);
    this.pending.clear();
    this.h.onExit(reason);
  }
}
