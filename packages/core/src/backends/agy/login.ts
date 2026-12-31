// Signing in to agy in its ACP mode (T-422, tried on agy 1.6.7, 2027-01-01): `authenticate` opens the browser, the user chooses the account
// there, no code to paste, and the login is in `AGY_PLAIN_TOKEN_FILE` before the answer comes. (`agy acp --login` wants a code pasted;
// `agy login` saves nothing for an account that has to be verified.) To `accounts/login.ts` it looks like any login command.
import { spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { PassThrough } from "node:stream";
import type { LoginProcess } from "../../accounts/login.js";
import { initializeParams } from "../shared/acp/protocol.js";
import { METHOD_NOT_FOUND, RpcError, RpcPeer } from "../shared/jsonRpc.js";

const METHOD = "oauth-personal";
const LINK_POLL_MS = 300;
const PIPES_MS = 1_000;
/** How long agy may still answer by itself once its log says that the sign-in failed. */
const ANSWER_MS = 1_500;

/** What only its log says: the page agy opened, on this PC, and why its last try to sign in failed. */
function logged(geminiDir: string): { link?: string; failed?: string } {
  try {
    const logs = path.join(geminiDir, "antigravity-cli", "log");
    const said = readdirSync(logs).map((f) => readFileSync(path.join(logs, f), "utf8")).join("\n");
    const link = said.match(/Opening browser for Google sign-in: (http:\/\/127\.0\.0\.1:\d+\/\S*)\s/)?.[1];
    const last = [...said.matchAll(/\[auth-login\] (.*)\n/g)].at(-1)?.[1] ?? "";
    const failed = / done .*\boutcome=error\b/.test(last) ? (last.match(/\berror_kind=([\w-]+)/)?.[1] ?? "unknown") : undefined;
    return { ...(link ? { link } : {}), ...(failed ? { failed } : {}) };
  } catch {
    return {}; // no log yet
  }
}

/** Every text in an error: what Google says may be in its data. */
const words = (v: unknown): string[] => (typeof v === "string" ? [v] : v && typeof v === "object" ? Object.values(v).flatMap(words) : []);

/** `env` has the temp home folder (`AgySlot.homeVar`, `loginEnv`). */
export function agyAcpLogin(env: NodeJS.ProcessEnv, start: typeof spawn = spawn): LoginProcess {
  const dir = path.join(env.USERPROFILE!, ".gemini");
  const agy = start("agy", ["acp", "--gemini-dir", dir], { cwd: env.USERPROFILE!, stdio: ["pipe", "pipe", "pipe"], windowsHide: true, env });
  const events = new EventEmitter();
  const stdout = new PassThrough();
  const stderr = new PassThrough();
  let code: number | undefined;
  const over = (c: number, said = "") => {
    if (code !== undefined) return;
    code = c;
    clearInterval(looking);
    if (said) stderr.write(`Error: ${said}\n`);
    agy.kill();
  };
  let shown = false;
  let failedAt: number | undefined;
  const looking = setInterval(() => {
    const { link, failed } = logged(dir);
    if (link && !shown) stdout.write(`${link}\n`);
    shown ||= link !== undefined;
    // An account that Google turns down (2027-01-01): agy logs `error_kind=ineligible` and leaves `authenticate` without an answer for good.
    if (!failed) failedAt = undefined;
    else if (Date.now() - (failedAt ??= Date.now()) >= ANSWER_MS) over(1, `sign-in failed: ${failed}`);
  }, LINK_POLL_MS);
  agy.on("error", (e) => {
    clearInterval(looking);
    events.emit("error", e);
  });
  // Its own end, also after `over`: only then does nothing write into its folder any more.
  let gone = false;
  const end = (c: number | null) => {
    if (gone) return;
    gone = true;
    clearInterval(looking);
    // Its last words come through `asked`, which its end settles.
    void asked.then(() => {
      stdout.end();
      stderr.end();
      events.emit("exit", code ?? (c || 1));
    });
  };
  agy.on("close", end);
  // Something it started may hold its pipes open.
  agy.on("exit", (c) => setTimeout(end, PIPES_MS, c));
  const rpc = new RpcPeer(agy, { onRequest: () => Promise.reject(new RpcError(METHOD_NOT_FOUND, "nothing here")), onNotify: () => {}, onExit: () => {} }, "agy acp");
  const asked = (async () => {
    const init = await rpc.request<{ authMethods?: Array<{ id?: unknown }> }>("initialize", initializeParams({ name: "silence", title: "5ilence", version: "0.1.0" }));
    if (!init.authMethods?.some((m) => m.id === METHOD)) return over(1, `unknown auth method: ${METHOD}`);
    await rpc.request("authenticate", { methodId: METHOD });
    over(0);
  })().catch((e: unknown) => over(1, [e instanceof Error ? e.message : String(e), ...words((e as { data?: unknown }).data)].join(" ").replace(/\s+/g, " ")));
  return { stdout, stderr, pid: agy.pid, kill: () => agy.kill(), on: (event: string, cb: (...a: never[]) => void) => events.on(event, cb as never) };
}
