import { spawn, type ChildProcess } from "node:child_process";
import { afterEach, describe, expect, it } from "vitest";
import { startQuitGuard } from "./quitGuard";

/** Stands in for a Studio stuck in its native teardown. */
let stuck: ChildProcess | undefined;
const start = () => (stuck = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore", windowsHide: true }));
const ended = (p: ChildProcess, ms: number) =>
  new Promise<boolean>((resolve) => {
    if (p.exitCode !== null || p.signalCode !== null) return resolve(true);
    const timer = setTimeout(() => resolve(false), ms);
    p.once("exit", () => {
      clearTimeout(timer);
      resolve(true);
    });
  });

afterEach(() => void stuck?.kill());

describe("quit guard (T-279)", () => {
  it("ends a Studio that is still there at the deadline, not before", async () => {
    const p = start();
    const deadline = Date.now() + 1_500;
    startQuitGuard(deadline, p.pid!, process.execPath);
    expect(await ended(p, 15_000)).toBe(true);
    expect(Date.now()).toBeGreaterThanOrEqual(deadline);
  }, 20_000);

  it.runIf(process.platform === "win32")("leaves another program alone that got the same pid", async () => {
    const p = spawn("ping", ["-n", "20", "127.0.0.1"], { stdio: "ignore", windowsHide: true });
    stuck = p;
    startQuitGuard(Date.now(), p.pid!, process.execPath);
    expect(await ended(p, 3_000)).toBe(false);
  }, 10_000);
});
