import { mkdtemp, realpath, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { defaultShell, Terminals, type Pty, type PtyOptions } from "./terminals.js";

class FakePty implements Pty {
  written: string[] = [];
  sizes: [number, number][] = [];
  killed = false;
  private cb: ((d: string) => void) | undefined;
  constructor(readonly opts: PtyOptions) {}
  write(d: string) {
    this.written.push(d);
  }
  resize(cols: number, rows: number) {
    this.sizes.push([cols, rows]);
  }
  kill() {
    this.killed = true;
  }
  onData(cb: (d: string) => void) {
    this.cb = cb;
  }
  emit(d: string) {
    this.cb?.(d);
  }
}

function fake() {
  const made: FakePty[] = [];
  const t = new Terminals((o) => {
    const p = new FakePty(o);
    made.push(p);
    return p;
  });
  return { t, made };
}

describe("Terminals (fake pty)", () => {
  it("starts in the chat's folder, writes, and streams output for that chat", () => {
    const { t, made } = fake();
    const out: [string, string][] = [];
    t.start("s1", { cwd: "/w", cols: 100, rows: 16 }, (id, d) => out.push([id, d]));
    expect(made[0]!.opts).toEqual({ cwd: "/w", cols: 100, rows: 16 });
    t.write("s1", "ls\r");
    expect(made[0]!.written).toEqual(["ls\r"]);
    made[0]!.emit("a.txt");
    expect(out).toEqual([["s1", "a.txt"]]);
  });

  it("restart replaces the old terminal and drops its output", () => {
    const { t, made } = fake();
    const out: string[] = [];
    t.start("s1", { cwd: "/w", cols: 80, rows: 24 }, (_id, d) => out.push(d));
    t.start("s1", { cwd: "/w", cols: 80, rows: 24 }, (_id, d) => out.push(d));
    expect(made[0]!.killed).toBe(true);
    made[0]!.emit("old");
    made[1]!.emit("new");
    expect(out).toEqual(["new"]);
  });

  it("ifMissing keeps a running terminal and its output; starts one when there is none", () => {
    const { t, made } = fake();
    const out: string[] = [];
    expect(t.start("s1", { cwd: "/w", cols: 80, rows: 24 }, (_id, d) => out.push(d), true)).toBe(true);
    expect(t.start("s1", { cwd: "/w", cols: 80, rows: 24 }, (_id, d) => out.push(d), true)).toBe(false);
    expect(made).toHaveLength(1);
    expect(made[0]!.killed).toBe(false);
    made[0]!.emit("still here");
    expect(out).toEqual(["still here"]);
  });

  it("resize follows the pane; no terminal fails", () => {
    const { t, made } = fake();
    t.start("s1", { cwd: "/w", cols: 100, rows: 16 }, () => undefined);
    t.resize("s1", 140, 40);
    expect(made[0]!.sizes).toEqual([[140, 40]]);
    expect(() => t.resize("nope", 80, 24)).toThrow(/no terminal/);
  });

  it("stop kills it; writing afterwards fails", () => {
    const { t, made } = fake();
    t.start("s1", { cwd: "/w", cols: 80, rows: 24 }, () => undefined);
    t.stop("s1");
    expect(made[0]!.killed).toBe(true);
    expect(t.has("s1")).toBe(false);
    expect(() => t.write("s1", "x")).toThrow(/no terminal/);
    expect(() => t.stop("missing")).not.toThrow();
  });

  it("uses PowerShell on Windows and bash elsewhere", () => {
    expect(defaultShell("win32")).toBe("powershell.exe");
    expect(defaultShell("linux")).toBe("bash");
  });
});

describe("Terminals (real node-pty)", () => {
  it("runs a real shell in the folder and returns its output", async () => {
    const dir = await realpath(await mkdtemp(path.join(os.tmpdir(), "silence-pty-")));
    const t = new Terminals();
    let out = "";
    const marker = "silence-pty-ok";
    // cols 500: at 120, PowerShell cuts a long temp path to "...\\silence..." in the `pwd` table (T-197).
    try {
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`no marker in output: ${out.slice(-500)}`)), 90_000);
        t.start("s1", { cwd: dir, cols: 500, rows: 30 }, (_id, d) => {
          out += d;
          // The marker appears once when typed (echo) and again as output; wait for the folder too.
          if (out.split(marker).length > 2 && out.toLowerCase().includes(path.basename(dir).toLowerCase())) {
            clearTimeout(timer);
            resolve();
          }
        });
        t.write("s1", `echo ${marker}; pwd\r`);
      });
    } finally {
      t.stopAll();
      await rm(dir, { recursive: true, force: true }).catch(() => undefined);
    }
    expect(out).toContain(marker);
  }, 120_000);
});
