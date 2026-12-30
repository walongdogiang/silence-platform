// T-280, common criterion 2: for a whole job this process starts nothing but the sandbox program and git, whatever part
// of the core does it. In a file of its own: it replaces the functions of `node:child_process` for this process.
import cp from "node:child_process";
import { syncBuiltinESMExports } from "node:module";
import path from "node:path";
import { afterEach, expect, it } from "vitest";
import { done, NODE, order, over, world } from "./jobs.testkit.js";

const real = { spawn: cp.spawn, execFile: cp.execFile, exec: cp.exec, fork: cp.fork, spawnSync: cp.spawnSync, execFileSync: cp.execFileSync, execSync: cp.execSync };
afterEach(() => {
  Object.assign(cp, real);
  syncBuiltinESMExports();
});

/** Record every program this process starts, by whatever function. */
function watch(): Array<{ file: string; args: string[] }> {
  const seen: Array<{ file: string; args: string[] }> = [];
  for (const [name, f] of Object.entries(real)) {
    (cp as unknown as Record<string, unknown>)[name] = (file: string, args: unknown, ...rest: unknown[]) => {
      seen.push({ file: String(file), args: Array.isArray(args) ? args.map(String) : [] });
      return (f as (...a: unknown[]) => unknown)(file, args, ...rest);
    };
  }
  syncBuiltinESMExports();
  return seen;
}

it("a job starts nothing but the sandbox and git, from the order until it is thrown away", { timeout: 150_000 }, async () => {
  const w = world({ verify: `${NODE} -e "process.exit(0)"` });
  const { jobs } = w.make([(t) => (t.write("a.txt", "two\n"), done())]);
  const seen = watch();
  const { id } = await jobs.start(order(w.root));
  expect(await over(jobs, id)).toMatchObject({ state: "done", checks: { state: "passed" } });
  await jobs.diff(id, 0);
  await jobs.discard(id);
  await jobs.shutdown();

  const [node, script] = w.f.command; // stands for `silence-sandbox.exe`
  const isSandbox = (s: { file: string; args: string[] }) => s.file === node && s.args[0] === script;
  const isGit = (s: { file: string }) => /^git(\.exe)?$/i.test(path.basename(s.file));
  expect(seen.filter((s) => !isSandbox(s) && !isGit(s))).toEqual([]);
  expect(seen.filter(isSandbox).length, "the recorder sees them").toBeGreaterThan(5);
  expect(seen.filter(isGit).length).toBeGreaterThan(5);
});
