// Sign an AI in inside the sandbox (T-286). The AI's own program does all of it: it waits for the browser on a port of its own
// (`http://localhost:…`), so no password, code or token ever passes through 5ilence. What comes out is the address of the
// sign-in page, and only when it is one of the AI's maker that leads back to this PC: the program runs next to whatever a
// paused job left there. Measured with the real ones on 2026-12-27: docs/security/permissions.md → Đăng nhập AI trong sandbox.
import { randomBytes } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { lastWords } from "../accounts/login.js";
import { AGY_HOSTS, agySignedIn, freshSettings, NO_ECH } from "./agy.js";
import type { JobCli } from "./ai.js";
import { CLAUDE_HOSTS, claudeExe, claudeSignedIn } from "./claude.js";
import { CODEX_HOSTS, codexSignedIn, forgetSettings } from "./codex.js";
import { type Sandbox, sandboxFailure } from "./sandbox.js";
import { agyExe, codexExe } from "./tools.js";

interface SignIn {
  exe: (tools: string) => string;
  args: string[];
  /** What the proxy opens meanwhile: what a job with this AI gets, no more. */
  hosts: readonly string[];
  /** Hosts of its sign-in page, by exact name. */
  pages: readonly string[];
  env?: Record<string, string>;
  /** What an AI of a paused job could have written there goes first, as before each start of a job. */
  before?: (sandbox: Sandbox) => Promise<void>;
  signedIn: (sandbox: Sandbox) => Promise<boolean>;
}

export const SIGN_IN: Record<JobCli, SignIn> = {
  claude: { exe: claudeExe, args: ["auth", "login"], hosts: CLAUDE_HOSTS, pages: ["claude.ai", "claude.com", "platform.claude.com"], env: { DISABLE_AUTOUPDATER: "1" }, signedIn: claudeSignedIn },
  codex: { exe: codexExe, args: ["login"], hosts: CODEX_HOSTS, pages: ["auth.openai.com"], before: forgetSettings, signedIn: codexSignedIn },
  agy: { exe: agyExe, args: ["login"], hosts: AGY_HOSTS, pages: ["accounts.google.com"], env: NO_ECH, before: freshSettings, signedIn: agySignedIn },
};

/** Codex and Claude would wait for ever; agy gives up after 5 minutes. */
export const SIGN_IN_MS = 10 * 60_000;
/** The self-test and the start of the program, on a slow PC. */
export const LINK_MS = 90_000;

/** The sign-in page in what the program wrote so far. Claude also prints a link that ends in a code to paste: not that one. */
export function signInPage(cli: JobCli, text: string): string | undefined {
  // Followed by something: else the rest of it is still to come.
  for (const [, link] of text.matchAll(/(https:\/\/[^\s"'<>]+)(?=[\s"'<>])/g)) {
    try {
      const u = new URL(link!);
      const back = new URL(u.searchParams.get("redirect_uri") ?? "");
      const here = back.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(back.hostname) && back.port !== "" && !back.username;
      if (here && SIGN_IN[cli].pages.includes(u.hostname) && !u.port && !u.username && !u.password) return u.href;
    } catch {
      /* not a link, or not one that comes back */
    }
  }
  return undefined;
}

export type SignInEnd = { ok: true } | { ok: false; reason: "timeout" | "no_link" | "failed"; detail?: string };

const LINK_VAR = "SILENCE_SIGN_IN_LINK";
/**
 * Claude gives the link that comes back to this PC only to the "browser" (`BROWSER`). This is one: it writes the link to a file,
 * which the second command below reads inside the sandbox. It lies in `tools`, where nothing in the sandbox can change it.
 */
async function browserStandIn(tools: string): Promise<string> {
  const file = path.join(tools, "sign-in", "open.cmd");
  await mkdir(path.dirname(file), { recursive: true });
  // Claude puts quotes around the link (2.1.327), so `&` in it is no end of a command. Without them the link would be cut, and
  // refused by `signInPage`: `no_link`, never a wrong page. (`CMDCMDLINE` has it whole either way, but wrote nothing under Claude.)
  await writeFile(file, `@echo off\r\n>"%${LINK_VAR}%" echo %*\r\n`);
  return file;
}
const READ_LINK = 'until IFS= read -r l 2>/dev/null < "$1"; do /usr/bin/sleep 0.2; done; /usr/bin/rm -f -- "$1"; printf "%s\\n" "$l"';

/**
 * Run the sign-in to its end; `onPage` gets the page once. To call it off, end the processes of the sandbox and let `stopped`
 * say so: this then answers `failed`. A failure of the sandbox itself is thrown.
 */
export async function signIn(cli: JobCli, sandbox: Sandbox, proxyEnv: Record<string, string>, onPage: (url: string) => void, limits: { totalMs?: number; linkMs?: number } = {}, stopped: () => boolean = () => false): Promise<SignInEnd> {
  const ai = SIGN_IN[cli];
  await ai.before?.(sandbox);
  const link = path.join(sandbox.tmp, `sign-in-${randomBytes(8).toString("hex")}`);
  const env = { ...proxyEnv, ...ai.env, ...(cli === "claude" ? { BROWSER: await browserStandIn(sandbox.tools), [LINK_VAR]: link } : {}) };
  // Called off while it got ready: there was no process to end then, and none may start now.
  if (stopped()) return { ok: false, reason: "failed", detail: "called off" };
  const child = sandbox.start([ai.exe(sandbox.tools), ...ai.args], { serve: true, env });
  const reader = cli === "claude" ? sandbox.start([sandbox.bash, "-c", READ_LINK, "link", link.replaceAll("\\", "/")], { serve: true }) : undefined;

  let [said, stderr, page] = ["", "", false];
  let why: "timeout" | "no_link" | undefined;
  const end = (reason: "timeout" | "no_link") => {
    why ??= reason;
    child.kill();
  };
  const timers = [setTimeout(() => end("timeout"), limits.totalMs ?? SIGN_IN_MS), setTimeout(() => page || end("no_link"), limits.linkMs ?? LINK_MS)];
  /** Each stream by itself: two of them at once would cut a link in the middle. */
  const listen = (stream: NodeJS.ReadableStream | null, own: boolean) => {
    let text = "";
    stream?.on("data", (d: Buffer) => {
      text = (text + d.toString("utf8")).slice(-16_384);
      if (own) said = (said + d.toString("utf8")).slice(-16_384);
      const url = page ? undefined : signInPage(cli, text);
      if (!url) return;
      page = true;
      onPage(url);
    });
  };
  listen(child.stdout, true);
  listen(child.stderr, true);
  listen(reader?.stdout ?? null, false);
  child.stderr?.on("data", (d: Buffer) => (stderr = (stderr + d.toString("utf8")).slice(-16_384)));
  for (const p of [child, reader]) p?.stdin?.on("error", () => {});
  reader?.on("error", () => {}); // without it there is no link, which is said
  try {
    const code = await new Promise<number | null>((ok) => {
      child.on("error", (e) => ((said += `\n${e.message}`), ok(null)));
      child.on("close", ok);
    });
    if (why) return { ok: false, reason: why, ...detailOf(why === "no_link" ? said : "") };
    const failure = sandboxFailure(code, stderr);
    if (failure) throw failure;
    // agy gives up by itself.
    if (code !== 0) return { ok: false, reason: /timed out/i.test(lastWords(said) ?? "") ? "timeout" : "failed", ...detailOf(said) };
  } finally {
    timers.forEach(clearTimeout);
    reader?.kill();
  }
  return (await ai.signedIn(sandbox)) ? { ok: true } : { ok: false, reason: "failed", detail: "it ended without signing in" };
}

/** The program's last words, without what a link, a token or an address carries. */
function detailOf(said: string): { detail?: string } {
  const words = lastWords(said.replace(/Paste code here if prompted > (?=\S)/, ""));
  return words ? { detail: words } : {};
}
