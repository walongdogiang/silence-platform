// JSON-RPC 2.0 over the core's WebSocket (T-014 channel), for the phone app (T-015.2). Reconnects with a
// backoff; the page asks again when it becomes visible (a phone that slept loses its socket).

export type ConnState = "connecting" | "open" | "closed" | "unauthorized";

type Pending = { resolve: (v: unknown) => void; reject: (e: Error) => void };

export class RpcError extends Error {
  constructor(
    message: string,
    readonly code: number,
  ) {
    super(message);
  }
}

const BACKOFF_MS = [1000, 2000, 5000, 10000];
/** A socket that closes before opening this many times in a row while the page itself loads: bad token. */
const REFUSED_LIMIT = 2;

export interface ClientDeps {
  url: string;
  token: string;
  /** Is the server up? (the page's own manifest answers): tells a refused token from a core that is off. */
  serverUp: () => Promise<boolean>;
  WebSocketImpl?: typeof WebSocket;
}

export class RemoteClient {
  private ws: WebSocket | null = null;
  private nextId = 1;
  private readonly pending = new Map<number, Pending>();
  private readonly listeners = new Set<(method: string, params: unknown) => void>();
  private readonly stateListeners = new Set<(s: ConnState) => void>();
  private retry = 0;
  private refused = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private stopped = false;
  state: ConnState = "closed";

  constructor(private readonly d: ClientDeps) {}

  onNotification(cb: (method: string, params: unknown) => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  onState(cb: (s: ConnState) => void): () => void {
    this.stateListeners.add(cb);
    return () => this.stateListeners.delete(cb);
  }

  /** Open now (also after a backoff wait, e.g. when the page becomes visible). */
  connect(): void {
    if (this.stopped || this.state === "unauthorized") return;
    if (this.ws && (this.ws.readyState === 0 || this.ws.readyState === 1)) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const Impl = this.d.WebSocketImpl ?? WebSocket;
    let opened = false;
    const ws = new Impl(this.d.url, ["silence.v1", `auth.${this.d.token}`]);
    this.ws = ws;
    this.set("connecting");
    ws.onopen = () => {
      opened = true;
      this.retry = 0;
      this.refused = 0;
      this.set("open");
    };
    ws.onmessage = (e) => this.receive(String(e.data));
    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.ws = null;
      for (const p of this.pending.values()) p.reject(new RpcError("connection lost", -32000));
      this.pending.clear();
      if (this.stopped) return this.set("closed");
      if (!opened) void this.checkRefused();
      else this.later();
    };
  }

  /** Stop for good (sign out). */
  close(): void {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    this.ws?.close();
    this.set("closed");
  }

  call<T>(method: string, params?: unknown): Promise<T> {
    const ws = this.ws;
    if (!ws || ws.readyState !== 1) return Promise.reject(new RpcError("not connected", -32000));
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject });
      ws.send(JSON.stringify({ jsonrpc: "2.0", id, method, ...(params !== undefined ? { params } : {}) }));
    });
  }

  private async checkRefused(): Promise<void> {
    const up = await this.d.serverUp().catch(() => false);
    if (up && ++this.refused >= REFUSED_LIMIT) return this.set("unauthorized");
    this.later();
  }

  private later(): void {
    this.set("closed");
    const wait = BACKOFF_MS[Math.min(this.retry++, BACKOFF_MS.length - 1)]!;
    this.timer = setTimeout(() => this.connect(), wait);
  }

  private receive(data: string): void {
    let msg: { id?: number | null; result?: unknown; error?: { code: number; message: string }; method?: string; params?: unknown };
    try {
      msg = JSON.parse(data);
    } catch {
      return;
    }
    if (typeof msg.method === "string" && msg.id === undefined) {
      for (const cb of this.listeners) cb(msg.method, msg.params);
      return;
    }
    if (typeof msg.id !== "number") return;
    const p = this.pending.get(msg.id);
    if (!p) return;
    this.pending.delete(msg.id);
    if (msg.error) p.reject(new RpcError(msg.error.message, msg.error.code));
    else p.resolve(msg.result);
  }

  private set(s: ConnState): void {
    if (this.state === s) return;
    this.state = s;
    for (const cb of this.stateListeners) cb(s);
  }
}
