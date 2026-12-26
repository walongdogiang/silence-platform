import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CoreSupervisor, type CoreState } from "./coreSupervisor";

/** A fake core: each `start` makes one handle the test can crash; `fail` makes the next start reject. */
function fakeCores() {
  const handles: Array<{ id: number; stopped: boolean; exit: (code: number) => void; quit(): Promise<void>; stop(): void }> = [];
  let failNext = 0;
  let hold: Array<() => void> | null = null;
  let quit: () => Promise<void> = async () => {};
  const start = vi.fn(async (onExit: (code: number) => void) => {
    if (hold) await new Promise<void>((r) => hold!.push(r));
    if (failNext > 0) {
      failNext--;
      throw new Error("core did not answer core.ping");
    }
    const h = {
      id: handles.length + 1,
      stopped: false,
      exit: (code: number) => onExit(code),
      quit: () => quit(),
      stop() {
        h.stopped = true;
      },
    };
    handles.push(h);
    return h;
  });
  return {
    start,
    handles,
    fail(n = 1) {
      failNext = n;
    },
    /** What the core does when asked to quit. */
    onQuit(fn: () => Promise<void>) {
      quit = fn;
    },
    /** Starts wait until `release()` (a slow core). */
    holdStarts() {
      hold = [];
    },
    release() {
      const waiting = hold ?? [];
      hold = null;
      for (const r of waiting) r();
    },
  };
}

function make(cores: ReturnType<typeof fakeCores>) {
  const states: CoreState[] = [];
  const ups: number[] = [];
  const errors: Array<{ auto: boolean }> = [];
  const sup = new CoreSupervisor({
    start: cores.start,
    onUp: (h) => ups.push(h.id),
    onState: (s) => states.push(s),
    onStartError: (_e, auto) => errors.push({ auto }),
  });
  return { sup, states, ups, errors };
}

const flush = () => vi.advanceTimersByTimeAsync(0);

describe("CoreSupervisor (T-155)", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("tells the UI when the core exits, then restarts it", async () => {
    const cores = fakeCores();
    const { sup, states, ups } = make(cores);
    await sup.connect();
    expect(sup.current?.id).toBe(1);
    expect(states.at(-1)).toEqual({ running: true, restarting: false });

    cores.handles[0]!.exit(3);
    expect(sup.current).toBeNull();
    expect(states.at(-1)).toEqual({ running: false, restarting: true, code: 3 });

    await vi.advanceTimersByTimeAsync(1_000);
    expect(sup.current?.id).toBe(2);
    expect(ups).toEqual([1, 2]);
    expect(states.at(-1)).toEqual({ running: true, restarting: false });
  });

  it("makes calls made while the restart waits wait for it instead of failing", async () => {
    const cores = fakeCores();
    const { sup } = make(cores);
    await sup.connect();
    cores.handles[0]!.exit(1);
    let ready = false;
    void sup.ready().then(() => (ready = true));
    await flush();
    expect(ready).toBe(false);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(ready).toBe(true);
    expect(sup.current?.id).toBe(2);
  });

  it("restarts quickly at most 3 times in 10 minutes, then says so (no crash loop)", async () => {
    const cores = fakeCores();
    const { sup, states } = make(cores);
    await sup.connect();
    for (let i = 0; i < 3; i++) {
      sup.current!.exit(1);
      await vi.advanceTimersByTimeAsync(1_000);
    }
    expect(cores.start).toHaveBeenCalledTimes(4);
    sup.current!.exit(7);
    await vi.advanceTimersByTimeAsync(59_000);
    expect(cores.start).toHaveBeenCalledTimes(4);
    expect(sup.current).toBeNull();
    expect(states.at(-1)).toEqual({ running: false, restarting: false, code: 7 });
    // Calls do not wait for a restart that is minutes away.
    await expect(sup.ready()).resolves.toBeUndefined();
  });

  it("never gives up: tries after 1, 5 and then every 15 minutes (T-349)", async () => {
    const cores = fakeCores();
    const { sup, states } = make(cores);
    await sup.connect();
    for (let i = 0; i < 3; i++) {
      sup.current!.exit(1);
      await vi.advanceTimersByTimeAsync(1_000);
    }
    sup.current!.exit(7);
    cores.fail(4);
    let calls = 4;
    for (const min of [1, 5, 15, 15]) {
      await vi.advanceTimersByTimeAsync(min * 60_000 - 1);
      expect(cores.start).toHaveBeenCalledTimes(calls);
      await vi.advanceTimersByTimeAsync(1);
      expect(cores.start).toHaveBeenCalledTimes(++calls);
      expect(states.at(-1)).toEqual({ running: false, restarting: false, code: 7 });
    }
    await vi.advanceTimersByTimeAsync(15 * 60_000);
    expect(sup.current).not.toBeNull();
    // It dies at once again: still slow. After ten good minutes it is quick again.
    sup.current!.exit(1);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(sup.current).toBeNull();
    await vi.advanceTimersByTimeAsync(14 * 60_000);
    expect(sup.current).not.toBeNull();
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    sup.current!.exit(1);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(sup.current).not.toBeNull();
  });

  it("restart button and quitting take the place of a slow try (T-349)", async () => {
    const cores = fakeCores();
    const { sup } = make(cores);
    cores.fail(1);
    await sup.connect();
    await sup.restart();
    expect(cores.start).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    expect(cores.start).toHaveBeenCalledTimes(2);

    const other = fakeCores();
    const two = make(other);
    other.fail(1);
    await two.sup.connect();
    two.sup.dispose();
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    expect(other.start).toHaveBeenCalledTimes(1);
  });

  it("restarts again once old crashes are more than 10 minutes back", async () => {
    const cores = fakeCores();
    const { sup } = make(cores);
    await sup.connect();
    for (let i = 0; i < 3; i++) {
      sup.current!.exit(1);
      await vi.advanceTimersByTimeAsync(1_000);
    }
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    sup.current!.exit(1);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(sup.current).not.toBeNull();
  });

  it("counts a failed restart as a try and keeps calls waiting for the next one", async () => {
    const cores = fakeCores();
    const { sup, states, errors } = make(cores);
    await sup.connect();
    cores.fail(1);
    cores.handles[0]!.exit(1);
    let ready = false;
    void sup.ready().then(() => (ready = true));
    await vi.advanceTimersByTimeAsync(1_000);
    expect(errors).toEqual([{ auto: true }]);
    expect(states.at(-1)).toEqual({ running: false, restarting: true, code: 1 });
    expect(ready).toBe(false);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(ready).toBe(true);
    expect(sup.current).not.toBeNull();
  });

  it("does not retry a failed first start at once; the restart button does", async () => {
    const cores = fakeCores();
    const { sup, states, errors } = make(cores);
    cores.fail(1);
    await sup.connect();
    expect(errors).toEqual([{ auto: false }]);
    expect(states.at(-1)).toEqual({ running: false, restarting: false });
    await vi.advanceTimersByTimeAsync(59_000);
    expect(cores.start).toHaveBeenCalledTimes(1);

    await expect(sup.restart()).resolves.toEqual({ running: true, restarting: false });
    expect(cores.start).toHaveBeenCalledTimes(2);
  });

  it("never starts a second core: restart while one runs or is starting is a no-op", async () => {
    const cores = fakeCores();
    const { sup } = make(cores);
    await sup.connect();
    await sup.restart();
    expect(cores.start).toHaveBeenCalledTimes(1);

    cores.handles[0]!.exit(1);
    const during = sup.restart(); // the user clicks while the automatic restart waits
    await vi.advanceTimersByTimeAsync(1_000);
    await during;
    expect(cores.start).toHaveBeenCalledTimes(2);
  });

  it("handles an exit during the start once (as a failed start), not twice", async () => {
    const cores = fakeCores();
    const { sup, states } = make(cores);
    await sup.connect();
    cores.holdStarts();
    cores.handles[0]!.exit(1);
    await vi.advanceTimersByTimeAsync(1_000);
    // The old handle's exit firing again (or late) must not start another core.
    cores.handles[0]!.exit(1);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(cores.start).toHaveBeenCalledTimes(2);
    cores.release();
    await flush();
    expect(sup.current?.id).toBe(2);
    expect(states.filter((s) => s.restarting)).toHaveLength(1);
  });

  it("dispose stops the core and cancels a pending restart", async () => {
    const cores = fakeCores();
    const { sup } = make(cores);
    await sup.connect();
    cores.handles[0]!.exit(1);
    sup.dispose();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(cores.start).toHaveBeenCalledTimes(1);
    await expect(sup.ready()).resolves.toBeUndefined();
  });

  it("shutdown waits for the core to stop its chats, and that exit is no crash (T-279)", async () => {
    const cores = fakeCores();
    const { sup, states } = make(cores);
    await sup.connect();
    cores.onQuit(async () => {
      await new Promise((r) => setTimeout(r, 500));
      expect(cores.handles[0]!.stopped).toBe(false);
      cores.handles[0]!.exit(0);
    });
    let done = false;
    const p = sup.shutdown(3_000).then((ended) => {
      expect(ended).toBe(true);
      done = true;
    });
    await vi.advanceTimersByTimeAsync(499);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await p;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(cores.start).toHaveBeenCalledTimes(1);
    expect(states.some((s) => s.restarting)).toBe(false);
  });

  it("shutdown stops a core that does not answer in time or fails (T-279)", async () => {
    for (const quit of [() => new Promise<void>(() => {}), () => Promise.reject(new Error("port closed"))]) {
      const cores = fakeCores();
      const { sup } = make(cores);
      await sup.connect();
      cores.onQuit(quit);
      const p = sup.shutdown(3_000);
      await vi.advanceTimersByTimeAsync(3_000);
      expect(await p).toBe(false);
      expect(cores.handles[0]!.stopped).toBe(true);
      expect(sup.current).toBeNull();
    }
  });

  it("dispose during a start stops the core that comes up late", async () => {
    const cores = fakeCores();
    const { sup } = make(cores);
    cores.holdStarts();
    const first = sup.connect();
    await flush();
    sup.dispose();
    cores.release();
    await first;
    expect(cores.handles[0]!.stopped).toBe(true);
    expect(sup.current).toBeNull();
  });
});
