// Add an account (T-227): run the CLI's own login with an empty, temporary login folder, so the login
// in use is never touched (`codex login` over a logged-in `~/.codex` revokes the old token: manual test
// 2026-12-18). The sign-in URL the CLI prints goes to Studio; the token never does.
import { spawn } from "node:child_process";
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { agyAcpLogin } from "../backends/agy/login.js";
import { claudeEnv } from "../backends/claude/env.js";
import { signInPage } from "../jobs/signIn.js";
import { findTools } from "../jobs/tools.js";
import { removeTemp } from "./slots.js";

export interface LoginProcess {
  stdout: NodeJS.ReadableStream | null;
  stderr: NodeJS.ReadableStream | null;
  on(event: "exit", cb: (code: number | null) => void): unknown;
  on(event: "error", cb: (err: Error) => void): unknown;
  kill(): unknown;
  pid?: number | undefined;
}

/** Starts the login command of `cli` with `env` (the temp folder set in it); `old`: the one from before (agy). */
export type LoginSpawn = (cli: string, env: NodeJS.ProcessEnv, old?: boolean) => LoginProcess;

export const defaultLoginSpawn: LoginSpawn = (cli, env, old) => {
  // `agy` is a real executable: no shell. `login` first asks Google whether the account may be used: one to be verified it does not save,
  // but it prints the link for that (T-421, T-422).
  if (cli === "agy") return old ? spawn("agy", ["login"], { stdio: ["ignore", "pipe", "pipe"], windowsHide: true, env }) : agyAcpLogin(env);
  const win = process.platform === "win32";
  if (cli === "claude") {
    // The one chats run too, so an installed `claude` is not needed.
    const exe = findTools({}).claude;
    if (!exe) throw Object.assign(new Error("Claude's program was not found next to the Agent SDK"), { code: "ENOENT" });
    // stdin stays open: Claude also takes a pasted code there, and may read its end as "cancelled".
    return spawn(exe, ["auth", "login"], { stdio: ["pipe", "pipe", "pipe"], windowsHide: true, env: { ...claudeEnv(env), DISABLE_AUTOUPDATER: "1" } });
  }
  if (cli !== "codex") throw new Error(`no login command for ${cli}`);
  // Fixed arguments; on Windows `codex` is an npm `.cmd` shim, which needs a shell.
  return spawn(win ? "codex.cmd" : "codex", ["login"], { stdio: ["ignore", "pipe", "pipe"], shell: win, windowsHide: true, env });
};

export const LOGIN_TIMEOUT_MS = 10 * 60_000;
/** Longest a failed login's last words may take to arrive after its exit. */
const LAST_WORDS_MS = 300;
export const TMP_PREFIX = "tmp-";

const LINK_VAR = "SILENCE_SIGN_IN_LINK";
const LINK_PREFIX = "link-";
/** How long the link may take: without it there is nothing the user could do. */
const LINK_MS = 90_000;
/**
 * Claude prints only a link that ends in a code to paste; the one that comes back to this PC goes to the "browser" (`BROWSER`).
 * This one writes it down for Studio's Copy link, then opens the real browser (as `jobs/signIn.ts` does in the sandbox).
 */
async function browserStandIn(accountsDir: string): Promise<string> {
  const file = path.join(accountsDir, "open-sign-in.cmd");
  await mkdir(accountsDir, { recursive: true });
  // Claude puts quotes around the link, so `&` in it is no end of a command.
  await writeFile(file, `@echo off\r\n>"%${LINK_VAR}%" echo %*\r\nstart "" %*\r\n`);
  return file;
}

/** The user, or Google in the browser, said No: another command would only ask the same once more. */
const SAID_NO = /\b(?:access.denied|denied|cancell?ed|declined)\b/i;
/**
 * The new command left it open what is the matter (T-422): another version of the CLI, words nobody knows, or an account to verify without
 * the page for it. The command from before says that for certain.
 */
export const unclear = (o: LoginOutcome): boolean => !o.ok && ((o.reason === "verify" && !o.link) || (o.reason === "failed" && !SAID_NO.test(o.detail ?? "")));

/** The provider turned down an account, so the user had chosen one: a page that merely opened does not say that. */
export const aboutAccount = (o: LoginOutcome): boolean => !o.ok && (o.reason === "verify" || /\bineligible\b/i.test(o.detail ?? ""));

/** First sign-in link in the CLI's output: a page on the web, or the one on this PC that leads there (agy). */
export function loginUrl(text: string): string | undefined {
  return text.match(/(?:https:\/\/|http:\/\/127\.0\.0\.1:\d+\/)[^\s"'<>]+/)?.[0];
}

/** The CLI's last words about a failed login, safe to show and log: no link parameters, emails or tokens. */
export function lastWords(output: string): string | undefined {
  const lines = output
    .replace(/\u001b\[[0-9;]*[A-Za-z]/g, "")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const line = lines.map((l) => l.replace(/^Paste code here if prompted > (?=\S)/, "")).filter((l) => /error|fail|denied|not |unable|timed out/i.test(l)).at(-1) ?? lines.at(-1);
  return line
    ?.replace(/(https?:\/\/[^\s?#]+)[?#]\S*/g, "$1")
    .replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, "<email>")
    .replace(/\b(ya29\.|1\/\/|4\/)\S+|[\w-]{20,}(\.[\w-]+)*/g, "…")
    .slice(0, 400);
}

/** `verify`: the provider wants the account verified first; `link` = the page for it. It is the account's own: never logged or sent on. */
export type LoginOutcome = { ok: true; data: Buffer } | { ok: false; reason: "verify"; link?: string } | { ok: false; reason: "cancelled" | "timeout" | "failed" | "not_found" | "same_account"; detail?: string };

/** `adopt` turned down a login that went through. */
export class LoginRefused extends Error {
  constructor(
    readonly reason: "failed" | "same_account",
    message: string,
  ) {
    super(message);
  }
}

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
  /** The login file the command writes; none = the CLI keeps its login in `folder`, which is never read. */
  fileName?: string;
  /** Others it may write in its place. */
  otherFiles?: readonly string[];
  /** The login command from before (`LoginSpawn`). */
  old?: boolean;
  /** Sign in here instead, and keep it (Claude); `drop` removes it when the login fails. */
  folder?: { dir: string; drop: () => Promise<void> };
  /** More environment for the command, given its temp folder. */
  loginEnv?: (dir: string) => Record<string, string>;
  /** What to keep of the login file, while its folder still exists. */
  adopt?: (dir: string, data: Buffer) => Promise<Buffer>;
  /** `CredentialSlot.demand` */
  demand?: (said: string) => { link?: string } | undefined;
  env?: NodeJS.ProcessEnv;
  spawnFn?: LoginSpawn;
  kill?: (pid: number) => Promise<void>;
  timeoutMs?: number;
  onUrl: (url: string) => void;
}): LoginRun {
  const id = randomUUID();
  const dir = o.folder?.dir ?? path.join(o.accountsDir, `${TMP_PREFIX}${id}`);
  let keep = false;
  let proc: LoginProcess | undefined;
  /** Claude: where the stand-in browser writes the link. */
  const linkFile = o.cli === "claude" ? path.join(o.accountsDir, `${LINK_PREFIX}${id}`) : undefined;
  let looking: ReturnType<typeof setInterval> | undefined;
  let stop: ((r: "cancelled" | "timeout" | "no_link") => void) | undefined;
  let cancelled = false;
  /** Killing the login's process tree: over before the temp folder goes, so nothing writes a token there later. */
  let killing: Promise<unknown> | undefined;
  const done = (async (): Promise<LoginOutcome> => {
    try {
      // The folder of the login file too: a CLI may only write into it, not make it (agy).
      await mkdir(o.fileName ? path.dirname(path.join(dir, o.fileName)) : dir, { recursive: true });
      const browser = linkFile ? { BROWSER: await browserStandIn(o.accountsDir), [LINK_VAR]: linkFile } : {};
      let said = "";
      const outcome = await new Promise<{ code: number | null; stopped?: "cancelled" | "timeout" | "no_link"; error?: Error }>((resolve) => {
        if (cancelled) {
          resolve({ code: null, stopped: "cancelled" });
          return;
        }
        try {
          proc = (o.spawnFn ?? defaultLoginSpawn)(o.cli, { ...(o.env ?? process.env), [o.homeVar]: dir, ...o.loginEnv?.(dir), ...browser }, o.old);
        } catch (e) {
          resolve({ code: null, error: e as Error });
          return;
        }
        let seen = false;
        let settled = false;
        let tail = "";
        const read = (chunk: Buffer | string) => {
          said = (said + chunk.toString()).slice(-16_000);
          if (seen || settled || linkFile) return;
          tail = (tail + chunk.toString()).slice(-4000);
          // From here on a link is the one to verify the account.
          if (o.demand?.(tail)) return;
          const url = loginUrl(tail);
          // A URL cut at the chunk end would be wrong: wait for the whitespace after it.
          if (url && /\s/.test(tail.slice(tail.indexOf(url) + url.length, tail.indexOf(url) + url.length + 1))) {
            seen = true;
            o.onUrl(url);
          }
        };
        if (linkFile)
          looking = setInterval(() => {
            void readFile(linkFile, "utf8").then((text) => {
              const url = signInPage("claude", text);
              if (!url || seen || settled) return;
              seen = true;
              clearInterval(looking);
              o.onUrl(url);
            }, () => undefined);
          }, 200);
        const linkTimer = linkFile ? setTimeout(() => seen || stop?.("no_link"), LINK_MS) : undefined;
        proc.stdout?.on("data", read);
        proc.stderr?.on("data", read);
        const timer = setTimeout(() => stop?.("timeout"), o.timeoutMs ?? LOGIN_TIMEOUT_MS);
        const end = (r: { code: number | null; stopped?: "cancelled" | "timeout" | "no_link"; error?: Error }) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          clearTimeout(linkTimer);
          resolve(r);
        };
        stop = (why) => {
          if (settled) return;
          const pid = proc?.pid;
          end({ code: null, stopped: why });
          if (pid && o.kill) killing = o.kill(pid).catch(() => undefined);
          else proc?.kill();
        };
        const { stdout, stderr } = proc;
        proc.on("exit", (code) => {
          if (code === 0 || !o.demand) return end({ code });
          const closed = [stdout, stderr].map((s) => new Promise<void>((r) => (s && !(s as { readableEnded?: boolean }).readableEnded ? s.once("end", r) : r())));
          void Promise.race([Promise.all(closed), new Promise((r) => setTimeout(r, LAST_WORDS_MS))]).then(() => end({ code }));
        });
        proc.on("error", (error) => end({ code: null, error }));
      });
      if (outcome.stopped === "no_link") return { ok: false, reason: "failed", detail: "it gave no sign-in link" };
      if (outcome.stopped) return { ok: false, reason: outcome.stopped };
      if (outcome.error) {
        const nf = (outcome.error as NodeJS.ErrnoException).code === "ENOENT";
        return { ok: false, reason: nf ? "not_found" : "failed", detail: outcome.error.message };
      }
      const saved = async (): Promise<Buffer | null> => {
        for (const f of o.fileName ? [o.fileName, ...(o.otherFiles ?? [])] : []) {
          const data = await readFile(path.join(dir, f)).catch(() => null);
          if (data) return data;
        }
        return null;
      };
      if (outcome.code !== 0) {
        const demand = o.demand?.(said);
        // Saved all the same (agy): then it need not be chosen in the browser again. Whether it is good for anything, the AI is asked next.
        const data = o.demand && !cancelled ? await saved() : null;
        if (data) {
          const kept = o.adopt ? await o.adopt(dir, data) : data;
          if (cancelled) return { ok: false, reason: "cancelled" };
          keep = true;
          return { ok: true, data: kept };
        }
        if (demand) return { ok: false, reason: "verify", ...demand };
        const words = lastWords(said);
        // agy gives up by itself after 5 minutes.
        return { ok: false, reason: /timed out/i.test(words ?? "") ? "timeout" : "failed", detail: words ?? `exit code ${outcome.code}` };
      }
      const data = o.fileName ? await saved() : Buffer.alloc(0);
      if (!data) return { ok: false, reason: "failed", detail: `the login wrote no ${o.fileName}` };
      const kept = o.adopt ? await o.adopt(dir, data) : data;
      if (cancelled) return { ok: false, reason: "cancelled" };
      keep = true;
      return { ok: true, data: kept };
    } catch (e) {
      if (e instanceof LoginRefused) return { ok: false, reason: e.reason, detail: e.message };
      throw e;
    } finally {
      clearInterval(looking);
      await killing;
      if (linkFile) await rm(linkFile, { force: true }).catch(() => undefined);
      if (!o.folder) await removeTemp(dir).catch(() => undefined);
      else if (!keep) await o.folder.drop().catch(() => undefined);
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
  for (const n of names) if (n.startsWith(TMP_PREFIX) || n.startsWith(LINK_PREFIX)) await removeTemp(path.join(accountsDir, n)).catch(() => undefined);
}
