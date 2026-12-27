import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { describe, expect, it, vi } from "vitest";
import { CliGate, gatedBackend } from "./gate.js";
import type { Backend } from "../backends/types.js";
import { fakeInfo } from "../testing/fakeInfo.js";

class FakeProc extends EventEmitter {
  stdin = new PassThrough();
  stdout = new PassThrough();
  constructor(readonly pid: number) {
    super();
  }
  kill() {
    return true;
  }
  exit() {
    this.emit("exit", 0);
  }
}

const fast = { graceMs: 50, settleMs: 0 };

describe("CliGate", () => {
  it("a call made while closed waits until the gate opens", async () => {
    const gate = new CliGate(fast, async () => {});
    gate.close();
    let ran = false;
    const p = gate.through(async () => {
      ran = true;
      return 1;
    });
    await new Promise((r) => setTimeout(r, 20));
    expect(ran).toBe(false);
    gate.open();
    expect(await p).toBe(1);
    expect(ran).toBe(true);
  });

  it("drain waits for a process that exits late, and for a call half-way", async () => {
    const gate = new CliGate({ graceMs: 1000, settleMs: 0 }, async () => {});
    const proc = new FakeProc(7);
    gate.wrapSpawn(() => proc)();
    let finish!: () => void;
    const call = gate.through(() => new Promise<void>((r) => (finish = r)));
    gate.close();
    let drained = false;
    const d = gate.drain().then(() => (drained = true));
    await new Promise((r) => setTimeout(r, 20));
    expect(drained).toBe(false);
    proc.exit();
    await new Promise((r) => setTimeout(r, 20));
    expect(drained).toBe(false);
    finish();
    await call;
    await d;
    expect(drained).toBe(true);
    expect(gate.running).toBe(0);
  });

  it("a process that does not stop gets its tree killed", async () => {
    const proc = new FakeProc(42);
    const kill = vi.fn(async () => proc.exit());
    const gate = new CliGate(fast, kill);
    gate.wrapSpawn(() => proc)();
    await gate.drain();
    expect(kill).toHaveBeenCalledWith(42);
  });

  it("a real child process counts until close, not exit", async () => {
    const gate = new CliGate({ graceMs: 1000, settleMs: 0 }, async () => {});
    const proc = Object.assign(new FakeProc(5), { stdio: [] });
    gate.wrapSpawn(() => proc)();
    proc.exit();
    expect(gate.running).toBe(1);
    proc.emit("close", 0);
    expect(gate.running).toBe(0);
  });

  it("never kills the pid of a root that already exited (it may be reused); drain fails safe", async () => {
    const kill = vi.fn(async () => {});
    const gate = new CliGate(fast, kill);
    const proc = Object.assign(new FakeProc(9), { stdio: [] });
    gate.wrapSpawn(() => proc)();
    proc.exit(); // cmd.exe gone, a grandchild still holds the pipes
    await expect(gate.drain()).rejects.toThrow(/did not stop/);
    expect(kill).not.toHaveBeenCalled();
  });

  it("drain throws when a process survives the kill", async () => {
    const gate = new CliGate(fast, async () => {});
    gate.wrapSpawn(() => new FakeProc(1))();
    await expect(gate.drain()).rejects.toThrow(/did not stop/);
  });

  it("gatedBackend sends start, history and listModels through the gate", async () => {
    const gate = new CliGate(fast, async () => {});
    const b: Backend = {
      info: fakeInfo("codex"),
      start: vi.fn(async () => ({}) as never),
      history: vi.fn(async () => []),
      listModels: vi.fn(async () => []),
    };
    const g = gatedBackend(b, gate);
    gate.close();
    const calls = [g.start({} as never, {} as never), g.history!("t", "/"), g.listModels!()];
    await new Promise((r) => setTimeout(r, 10));
    expect(b.start).not.toHaveBeenCalled();
    expect(b.listModels).not.toHaveBeenCalled();
    gate.open();
    await Promise.all(calls);
    expect(b.history).toHaveBeenCalledWith("t", "/");
  });

  it("gatedBackend hands on all that a backend may have: what it forgets, the core takes for missing (T-367.2)", async () => {
    const row = { id: "m" } as never;
    const b: Backend = { info: fakeInfo("codex"), start: vi.fn(), history: vi.fn(), listModels: vi.fn(), fallbackModels: [{ id: "f", label: "F" }], catalog: () => [row], installed: async () => false };
    const gate = new CliGate(fast, async () => {});
    const g = gatedBackend(b, gate);
    expect(Object.keys(g).sort()).toEqual(Object.keys(b).sort());
    gate.close(); // these start nothing, so they do not wait
    expect([g.fallbackModels, g.catalog!([]), await g.installed!()]).toEqual([b.fallbackModels, [row], false]);
  });
});
