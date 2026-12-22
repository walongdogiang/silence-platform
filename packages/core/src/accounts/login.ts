// Add an account (T-227): run the CLI's own login with an empty, temporary login folder, so the login
// in use is never touched (`codex login` over a logged-in `~/.codex` revokes the old token: manual test
// 2026-12-18). The sign-in URL the CLI prints goes to Studio; the token never does.
import { spawn } from "node:child_process";
import { mkdir, readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { removeTemp } from "./slots.js";

export interface LoginProcess {
  stdout: NodeJS.ReadableStream | null;
  stderr: NodeJS.ReadableStream | null;
  on(event: "exit", cb: (code: number | null) => void): unknown;
  on(event: "error", cb: (err: Error) => void): unknown;
  kill(): unknown;
  pid?: number | undefined;
}

/** Starts the login command of `cli` with `env` (the temp folder set in it). */
export type LoginSpawn = (cli: string, env: NodeJS.ProcessEnv) => LoginProcess;

export const defaultLoginSpawn: LoginSpawn = (cli, env) => {
  // `agy` is a real executable: no shell.
  if (cli === "agy") return spawn("agy", ["login"], { stdio: ["ignore", "pipe", "pipe"], windowsHide: true, env });
  if (cli !== "codex") throw new Error(`no login command for ${cli}`);
  const win = process.platform === "win32";
  // Fixed arguments; on Windows `codex` is an npm `.cmd` shim, which needs a shell.
  return spawn(win ? "codex.cmd" : "codex", ["login"], { stdio: ["ignore", "pipe", "pipe"], shell: win, windowsHide: true, env });
};

export const LOGIN_TIMEOUT_MS = 10 * 60_000;
const TMP_PREFIX = "tmp-";

/** First sign-in link in the CLI's output. */
export function loginUrl(text: string): string | undefined {
  return text.match(/https:\/\/[^\s"'<>]+/)?.[0];
}

/** The CLI's last words about a failed login, safe to show and log: no link parameters, emails or tokens. */
export function lastWords(output: string): string | undefined {
  const lines = output
    .replace(/\u001b\[[0-9;]*[A-Za-z]/g, "")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const line = lines.filter((l) => /error|fail|denied|not |unable|timed out/i.test(l)).at(-1) ?? lines.at(-1);
  return line
    ?.replace(/(https?:\/\/[^\s?#]+)[?#]\S*/g, "$1")
    .replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, "<email>")
    .replace(/\b(ya29\.|1\/\/|4\/)\S+|[\w-]{20,}(\.[\w-]+)*/g, "…")
    .slice(0, 400);
}

export type LoginOutcome = { ok: true; data: Buffer } | { ok: false; reason: "cancelled" | "timeout" | "failed" | "not_found"; detail?: string };

export interface LoginRun {
  id: string;
  done: Promise<LoginOutcome>;
  cancel(): void;
}

/**
 * Start a login in `<accountsDir>/tmp-<id>`; `onUrl` gets the sign-in link once. The folder is removed
 * whatever happens. The outcome carries the login file's bytes for the store, nothing else.
 */
export function runLogin(o: {
  cli: string;
  accountsDir: string;
  homeVar: string;
  fileName: string;
  /** More environment for the command, given its temp folder. */
  loginEnv?: (dir: string) => Record<string, string>;
  /** What to keep of the login file, while its folder still exists. */
  adopt?: (dir: string, data: Buffer) => Promise<Buffer>;
  env?: NodeJS.ProcessEnv;
  spawnFn?: LoginSpawn;
  kill?: (pid: number) => Promise<void>;
  timeoutMs?: number;
  onUrl: (url: string) => void;
}): LoginRun {
  const id = randomUUID();
  const dir = path.join(o.accountsDir, `${TMP_PREFIX}${id}`);
  let proc: LoginProcess | undefined;
  let stop: ((r: "cancelled" | "timeout") => void) | undefined;
  let cancelled = false;
  /** Killing the login's process tree: over before the temp folder goes, so nothing writes a token there later. */
  let killing: Promise<unknown> | undefined;
  const done = (async (): Promise<LoginOutcome> => {
    try {
      // The folder of the login file too: a CLI may only write into it, not make it (agy).
      await mkdir(path.dirname(path.join(dir, o.fileName)), { recursive: true });
      let said = "";
      const outcome = await new Promise<{ code: number | null; stopped?: "cancelled" | "timeout"; error?: Error }>((resolve) => {
        if (cancelled) {
          resolve({ code: null, stopped: "cancelled" });
          return;
        }
        try {
          proc = (o.spawnFn ?? defaultLoginSpawn)(o.cli, { ...(o.env ?? process.env), [o.homeVar]: dir, ...o.loginEnv?.(dir) });
        } catch (e) {
          resolve({ code: null, error: e as Error });
          return;
        }
        let seen = false;
        let settled = false;
        let tail = "";
        const read = (chunk: Buffer | string) => {
          said = (said + chunk.toString()).slice(-4000);
          if (seen || settled) return;
          tail = (tail + chunk.toString()).slice(-4000);
          const url = loginUrl(tail);
          // A URL cut at the chunk end would be wrong: wait for the whitespace after it.
          if (url && /\s/.test(tail.slice(tail.indexOf(url) + url.length, tail.indexOf(url) + url.length + 1))) {
            seen = true;
            o.onUrl(url);
          }
        };
        proc.stdout?.on("data", read);
        proc.stderr?.on("data", read);
        const timer = setTimeout(() => stop?.("timeout"), o.timeoutMs ?? LOGIN_TIMEOUT_MS);
        const end = (r: { code: number | null; stopped?: "cancelled" | "timeout"; error?: Error }) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          resolve(r);
        };
        stop = (why) => {
          if (settled) return;
          const pid = proc?.pid;
          end({ code: null, stopped: why });
          if (pid && o.kill) killing = o.kill(pid).catch(() => undefined);
          else proc?.kill();
        };
        proc.on("exit", (code) => end({ code }));
        proc.on("error", (error) => end({ code: null, error }));
      });
      if (outcome.stopped) return { ok: false, reason: outcome.stopped };
      if (outcome.error) {
        const nf = (outcome.error as NodeJS.ErrnoException).code === "ENOENT";
        return { ok: false, reason: nf ? "not_found" : "failed", detail: outcome.error.message };
      }
      if (outcome.code !== 0) {
        const words = lastWords(said);
        // agy gives up by itself after 5 minutes.
        return { ok: false, reason: /timed out/i.test(words ?? "") ? "timeout" : "failed", detail: words ?? `exit code ${outcome.code}` };
      }
      const data = await readFile(path.join(dir, o.fileName)).catch(() => null);
      if (!data) return { ok: false, reason: "failed", detail: `the login wrote no ${o.fileName}` };
      const kept = o.adopt ? await o.adopt(dir, data) : data;
      return cancelled ? { ok: false, reason: "cancelled" } : { ok: true, data: kept };
    } finally {
      await killing;
      await removeTemp(dir).catch(() => undefined);
    }
  })();
  return { id, done, cancel: () => {
      cancelled = true;
      stop?.("cancelled");
    },
  };
}

/** Temp login folders left by a core that died mid-login: they hold a plain-text token. */
export async function sweepTempLogins(accountsDir: string): Promise<void> {
  const names = await readdir(accountsDir).catch(() => [] as string[]);
  for (const n of names) if (n.startsWith(TMP_PREFIX)) await removeTemp(path.join(accountsDir, n)).catch(() => undefined);
}
