// JSON-RPC 2.0 over the core's WebSocket (T-014 channel), for the phone app (T-015.2). Reconnects with a
// backoff; the page asks again when it becomes visible (a phone that slept loses its socket). A socket that died without a
// word is found out by asking (`core.ping`) while a call waits, and when the page wakes (T-280.7). A page nobody looks at
// lets go of the line and stops trying (T-349): notices come without it.

export type ConnState = "connecting" | "open" | "closed" | "unauthorized";

type Pending = { resolve: (v: unknown) => void; reject: (e: Error) => void };

export class RpcError extends Error {
  constructor(
    message: string,
    readonly code: number,
    /** The core's word for why (`PhoneErrorCode` of packages/protocol). */
    readonly reason?: string,
    /** With `pin_wrong`: tries that are left. */
    readonly left?: number,
  ) {
    super(message);
  }
}

/** `RpcError.code` when nobody knows whether the call arrived. */
export const LOST = -32000;
/** While a call waits, ask this often whether the computer is still there. */
export const ASK_MS = 10_000;
/**
 * How long that answer may take; longer after each time it did not come, until another call is answered: on a slow line it
 * waits behind a long history, and giving up each time would never let that through.
 */
export const PONG_MS = [5_000, 20_000, 60_000];
/** Out of sight this long: the line is closed. Long enough to look something up in another app. */
export const REST_MS = 30_000;
/** Without a line: go on trying this long, so that an order that got lost is still sent again (`RESEND_MS` of drafts.ts). */
export const REST_LOST_MS = 2 * 60_000;
const BACKOFF_MS = [1000, 2000, 5000, 10000];

export interface ClientDeps {
  url: string;
  key: string;
  /** Asked when a socket closed before it opened: does the core still take this key? Throws when it does not answer (off, no network). */
  mayConnect: () => Promise<boolean>;
  WebSocketImpl?: typeof WebSocket;
}

export class RemoteClient {
  private ws: WebSocket | null = null;
  private nextId = 1;
  private readonly pending = new Map<number, Pending>();
  private readonly listeners = new Set<(method: string, params: unknown) => void>();
  private readonly stateListeners = new Set<(s: ConnState) => void>();
  private retry = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private stopped = false;
  private watching: ReturnType<typeof setTimeout> | null = null;
  /** The answer to `core.ping` must come before this runs. */
  private late: ReturnType<typeof setTimeout> | null = null;
  private silent = 0;
  /** Out of sight since; `null` = the page is looked at. */
  private hiddenAt: number | null = null;
  private resting: ReturnType<typeof setTimeout> | null = null;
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
    const ws = new Impl(this.d.url, ["silence.v1", `auth.${this.d.key}`]);
    this.ws = ws;
    this.set("connecting");
    ws.onopen = () => {
      opened = true;
      this.retry = 0;
      this.set("open");
    };
    ws.onmessage = (e) => this.receive(String(e.data));
    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.ws = null;
      this.giveUp();
      if (this.stopped) return this.set("closed");
      if (!opened) void this.checkRefused();
      else this.later();
    };
  }

  /** The page is on screen again, or the network is back: connect, or make sure that the socket still leads somewhere. */
  wake(): void {
    this.hiddenAt = null;
    if (this.resting) clearTimeout(this.resting);
    this.resting = null;
    this.connect();
    this.ask();
  }

  /** The user does not wait: a try that hangs (a computer that is off answers nothing) makes way for a new one. */
  now(): void {
    if (this.ws?.readyState === 0) this.drop(this.ws);
    else this.connect();
  }

  /** The page is out of sight: let go of the line soon, but never under a call that waits. `wake` ends it. */
  hide(): void {
    if (this.stopped || this.hiddenAt !== null) return;
    this.hiddenAt = Date.now();
    const look = (): void => {
      const open = this.ws?.readyState === 1;
      if (this.pending.size || (!open && Date.now() - this.hiddenAt! < REST_LOST_MS)) {
        this.resting = setTimeout(look, 5_000);
        return;
      }
      this.resting = null;
      this.rest();
    };
    this.resting = setTimeout(look, REST_MS);
  }

  private rest(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const ws = this.ws;
    this.ws = null;
    if (ws) {
      ws.onopen = ws.onmessage = ws.onclose = null;
      ws.close();
    }
    this.giveUp();
    this.retry = 0;
    if (this.state !== "unauthorized") this.set("closed");
  }

  private ask(): void {
    const ws = this.ws;
    if (!ws || ws.readyState !== 1 || this.late) return;
    const patience = PONG_MS[Math.min(this.silent, PONG_MS.length - 1)];
    // The question stands behind what is still being sent (pictures): while that gets less, the line is alive.
    let left = ws.bufferedAmount;
    const over = () => {
      if (ws.bufferedAmount > 0 && ws.bufferedAmount < left) {
        left = ws.bufferedAmount;
        this.late = setTimeout(over, patience);
      } else this.drop(ws);
    };
    this.late = setTimeout(over, patience);
    this.send("core.ping").then(
      () => {
        if (this.ws !== ws || !this.late) return;
        clearTimeout(this.late);
        this.late = null;
      },
      () => undefined,
    );
  }

  /** Nobody answers: do not wait for `onclose`, which a dead peer holds up and which does nothing once another socket is there. */
  private drop(ws: WebSocket): void {
    if (this.ws !== ws) return;
    this.silent++;
    ws.onopen = ws.onmessage = ws.onclose = null;
    ws.close();
    this.ws = null;
    this.giveUp();
    this.connect();
  }

  private giveUp(): void {
    if (this.late) clearTimeout(this.late);
    this.late = null;
    const waiting = [...this.pending.values()];
    this.pending.clear();
    for (const p of waiting) p.reject(new RpcError("connection lost", LOST));
  }

  private watch(): void {
    this.watching ??= setTimeout(() => {
      this.watching = null;
      if (!this.pending.size) return;
      this.ask();
      this.watch();
    }, ASK_MS);
  }

  /** Stop for good (sign out). */
  close(): void {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    if (this.watching) clearTimeout(this.watching);
    if (this.resting) clearTimeout(this.resting);
    this.ws?.close();
    this.set("closed");
  }

  call<T>(method: string, params?: unknown): Promise<T> {
    const answer = this.send<T>(method, params);
    this.watch();
    return answer.then(
      (r) => {
        this.silent = 0;
        return r;
      },
      (e: unknown) => {
        if (!(e instanceof RpcError && e.code === LOST)) this.silent = 0;
        throw e;
      },
    );
  }

  private send<T>(method: string, params?: unknown): Promise<T> {
    const ws = this.ws;
    if (!ws || ws.readyState !== 1) return Promise.reject(new RpcError("not connected", LOST));
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject });
      ws.send(JSON.stringify({ jsonrpc: "2.0", id, method, ...(params !== undefined ? { params } : {}) }));
    });
  }

  private async checkRefused(): Promise<void> {
    // Only the core's own no ends it: a bad line must never cost the phone its key.
    const may = await this.d.mayConnect().catch(() => true);
    if (this.ws || this.stopped || (this.hiddenAt !== null && !this.resting)) return; // it rests, or the page woke meanwhile and connects anew: that one says how things are
    if (!may) return this.set("unauthorized");
    this.later();
  }

  private later(): void {
    this.set("closed");
    const wait = BACKOFF_MS[Math.min(this.retry++, BACKOFF_MS.length - 1)]!;
    this.timer = setTimeout(() => this.connect(), wait);
  }

  private receive(data: string): void {
    let msg: { id?: number | null; result?: unknown; error?: { code: number; message: string; data?: { code?: unknown; left?: unknown } }; method?: string; params?: unknown };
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
    const { code: reason, left } = msg.error?.data ?? {};
    if (msg.error) p.reject(new RpcError(msg.error.message, msg.error.code, typeof reason === "string" ? reason : undefined, typeof left === "number" ? left : undefined));
    else p.resolve(msg.result);
  }

  private set(s: ConnState): void {
    if (this.state === s) return;
    this.state = s;
    for (const cb of this.stateListeners) cb(s);
  }
}
