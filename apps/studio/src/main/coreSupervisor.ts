// Keeps the TS core running for the Studio (T-155). When the core process exits on its own, the UI is
// told at once and the core is started again, at most `maxRestarts` times per `windowMs` (no crash
// loop); after that, or when the first start fails, only the user's "Restart core" starts it.
// Never two cores: a start only begins when no core is up and no start is under way.

/** What the UI shows (`core_state` event, `core.status`). `code`: exit code of the core that stopped. */
export interface CoreState {
  running: boolean;
  /** Down, and an automatic restart is on its way. */
  restarting: boolean;
  code?: number;
}

export interface CoreSupervisorOpts<H> {
  /** Start one core; `onExit` fires when that process ends on its own. Rejects if it does not come up. */
  start: (onExit: (code: number) => void) => Promise<H>;
  /** A core came up (first start or restart): hook its notifications. */
  onUp: (handle: H) => void;
  onState: (state: CoreState) => void;
  /** A start failed; `auto` = it was an automatic restart. */
  onStartError?: (err: unknown, auto: boolean) => void;
  maxRestarts?: number;
  windowMs?: number;
  delayMs?: number;
}

export class CoreSupervisor<H extends { quit(): Promise<void>; stop(): void }> {
  private handle: H | null = null;
  /** Start counter; an exit only counts when it comes from the core that is up (`upGen`). */
  private gen = 0;
  private upGen = 0;
  /** A start is waiting (restart delay) or running. */
  private inFlight = false;
  private readyP: Promise<void> = Promise.resolve();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private wake: (() => void) | null = null;
  /** When each automatic restart was planned, for the crash-loop limit. */
  private restarts: number[] = [];
  private disposed = false;
  private st: CoreState = { running: false, restarting: false };
  private readonly max: number;
  private readonly windowMs: number;
  private readonly delayMs: number;

  constructor(private readonly o: CoreSupervisorOpts<H>) {
    this.max = o.maxRestarts ?? 3;
    this.windowMs = o.windowMs ?? 10 * 60_000;
    this.delayMs = o.delayMs ?? 1_000;
  }

  /** The core that is up, or null. */
  get current(): H | null {
    return this.handle;
  }

  state(): CoreState {
    return { ...this.st };
  }

  /** Settles once the core is up or no start is under way any more (never rejects). Calls wait on it (T-153). */
  ready(): Promise<void> {
    return this.readyP;
  }

  /** First start, when the app opens. A failure is reported, not retried by itself. */
  connect(): Promise<void> {
    return this.begin(0, false);
  }

  /** The user's "Restart core": starts a core only if none is up or on its way. */
  restart(): Promise<CoreState> {
    if (this.disposed || this.handle || this.inFlight) return this.readyP.then(() => this.state());
    return this.begin(0, false).then(() => this.state());
  }

  /**
   * App quits: let the core stop its chats for at most `ms`, then stop it for good. Never rejects;
   * `false` = it did not end by itself in time and was cut off.
   */
  async shutdown(ms: number): Promise<boolean> {
    this.disposed = true; // before the core exits: that exit is no crash to recover from
    const quit = this.handle?.quit().then(
      () => true,
      () => false,
    );
    let timer: ReturnType<typeof setTimeout> | undefined;
    const ended = quit ? await Promise.race([quit, new Promise<false>((r) => (timer = setTimeout(() => r(false), ms)))]) : true;
    clearTimeout(timer);
    this.dispose();
    return ended;
  }

  /** Stop the core at once, cancel a planned restart, stop a core that comes up late. */
  dispose(): void {
    this.disposed = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.wake?.();
    this.wake = null;
    this.handle?.stop();
    this.handle = null;
  }

  private begin(delay: number, auto: boolean): Promise<void> {
    this.inFlight = true;
    const p = new Promise<void>((resolve) => {
      const go = () => {
        this.timer = null;
        this.wake = null;
        void this.launch(auto).then(resolve);
      };
      if (delay > 0) {
        this.wake = resolve;
        this.timer = setTimeout(go, delay);
      } else go();
    });
    this.readyP = p;
    return p;
  }

  private launch(auto: boolean): Promise<void> {
    if (this.disposed) {
      this.inFlight = false;
      return Promise.resolve();
    }
    const gen = ++this.gen;
    return this.o.start((code) => this.exited(gen, code)).then(
      (h) => {
        this.inFlight = false;
        if (this.disposed) {
          h.stop();
          return;
        }
        this.handle = h;
        this.upGen = gen;
        this.o.onUp(h);
        this.emit({ running: true, restarting: false });
      },
      (err: unknown) => {
        this.inFlight = false;
        if (this.disposed) return;
        this.o.onStartError?.(err, auto);
        if (auto) return this.down(this.st.code);
        this.emit({ running: false, restarting: false, ...(this.st.code === undefined ? {} : { code: this.st.code }) });
      },
    );
  }

  private exited(gen: number, code: number): void {
    // An exit while starting is the start's failure (handled there); a late or repeated one is ignored.
    if (this.disposed || gen !== this.upGen || !this.handle) return;
    this.handle = null;
    void this.down(code);
  }

  /** The core is down: restart it after a short delay unless the crash-loop limit is reached. */
  private down(code: number | undefined): Promise<void> {
    const now = Date.now();
    this.restarts = this.restarts.filter((t) => now - t < this.windowMs);
    const withCode = code === undefined ? {} : { code };
    if (this.restarts.length >= this.max) {
      this.emit({ running: false, restarting: false, ...withCode });
      this.readyP = Promise.resolve();
      return this.readyP;
    }
    this.restarts.push(now);
    this.emit({ running: false, restarting: true, ...withCode });
    return this.begin(this.delayMs, true);
  }

  private emit(s: CoreState): void {
    this.st = s;
    this.o.onState({ ...s });
  }
}
