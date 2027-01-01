// How much of its limit agy has left (T-415.2): `agy usage --json`, no tokens (agy 1.6.7, 2026-12-31). The command takes no
// `--gemini-dir`, so for an account saved in Studio agy gets a home folder whose `.gemini` leads to the core's agy folder: the login is
// used where it is and never copied.
import { existsSync, lstatSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { RpcProcess } from "../shared/jsonRpc.js";
import type { UsageGroup } from "../types.js";
import { AGY_ACCOUNT_FILE, agyAccountEnv } from "./account.js";

const TIMEOUT_MS = 20_000;
const MAX_OUT = 256 * 1024;

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" ? (v as Record<string, unknown>) : {});
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/** Of each group of models, the limit it is nearest to. A limit without a number is left out. */
export function parseUsage(text: string): UsageGroup[] {
  const groups = list(obj(obj(obj(JSON.parse(text)).command).data).groups);
  return groups.flatMap((g) => {
    const { name, description, buckets } = obj(g);
    const limits = list(buckets).flatMap((b) => {
      const { remaining_fraction: left, reset_time } = obj(b);
      if (typeof left !== "number" || !Number.isFinite(left)) return [];
      const resetsAt = typeof reset_time === "string" ? Date.parse(reset_time) : NaN;
      return [{ used: 1 - Math.min(1, Math.max(0, left)), ...(Number.isFinite(resetsAt) ? { resetsAt } : {}) }];
    });
    // All that are used up have to open again.
    const worst = limits.sort((a, b) => b.used - a.used || (b.resetsAt ?? 0) - (a.resetsAt ?? 0))[0];
    const models = typeof description === "string" ? (description.split(":")[1] ?? "").split(",").map((m) => m.trim()).filter(Boolean) : [];
    return worst ? [{ name: typeof name === "string" ? name : "", models, ...worst }] : [];
  });
}

/**
 * The home folder for the account in `dir`. Checked every time: in a data folder that was copied the link still leads to the old one,
 * whose login agy would use and renew. One that is not as it should be is left alone.
 */
export function usageHome(dir: string): string {
  const home = `${dir}-home`;
  const link = path.join(home, ".gemini");
  mkdirSync(home, { recursive: true });
  if (!lstatSync(link, { throwIfNoEntry: false })) symlinkSync(path.resolve(dir), link, "junction");
  if (!lstatSync(link).isSymbolicLink() || !existsSync(link) || realpathSync(link) !== realpathSync(dir)) throw new Error(`${link} does not lead to ${dir}`);
  return home;
}

export async function readUsage(dir: string, env: NodeJS.ProcessEnv, spawn: (args: string[], env: NodeJS.ProcessEnv, cwd: string) => RpcProcess, timeoutMs = TIMEOUT_MS): Promise<UsageGroup[]> {
  const saved = existsSync(path.join(dir, AGY_ACCOUNT_FILE));
  const home = saved ? usageHome(dir) : undefined;
  // No repository: agy takes its working folder for one.
  const cwd = mkdtempSync(path.join(tmpdir(), "silence-agy-usage-"));
  try {
    return parseUsage(await run(spawn(["usage", "--json"], { ...agyAccountEnv(dir, env), ...(home ? { USERPROFILE: home, HOME: home } : {}) }, cwd), timeoutMs));
  } finally {
    try {
      rmSync(cwd, { recursive: true, force: true });
    } catch {
      /* still held for a moment: an empty temp folder */
    }
  }
}

function run(p: RpcProcess, timeoutMs: number): Promise<string> {
  return new Promise((resolve, reject) => {
    let out = "";
    const timer = setTimeout(() => {
      reject(new Error("no answer"));
      p.kill();
    }, timeoutMs);
    const over = (f: () => void) => {
      clearTimeout(timer);
      f();
    };
    p.stdout.on("data", (d: Buffer | string) => {
      if (out.length < MAX_OUT) out += String(d);
    });
    p.stderr?.on("data", () => {}); // it can name the account
    p.stdin.on("error", () => {});
    p.stdin.end();
    p.on("error", (e) => over(() => reject(e)));
    const ended = new Promise<void>((r) => p.stdout.on("end", r));
    // What it wrote may come after its exit.
    p.on("exit", (code) => (code === 0 ? void ended.then(() => over(() => resolve(out))) : over(() => reject(new Error(`exit ${code}`)))));
  });
}
