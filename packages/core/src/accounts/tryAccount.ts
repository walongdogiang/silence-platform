// Whether an account just signed in to answers (T-421), without making it the one in use: its login goes into a folder of its own for one
// short question, and is gone right after. A core that dies meanwhile leaves the folder to the startup sweep (`TMP_PREFIX`).
import { randomUUID } from "node:crypto";
import { copyFile, mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { STRICT_CHECK_FILE } from "../backends/agy/index.js";
import { agyLog } from "../backends/agy/retryLog.js";
import { demands, loginDemand } from "../backends/agy/verify.js";
import type { RpcProcess } from "../backends/shared/jsonRpc.js";
import type { Backend } from "../backends/types.js";
import { TMP_PREFIX } from "./login.js";
import { AgySlot, removeTemp } from "./slots.js";
import { checkAnswers, type VerifyCheck } from "./verify.js";

const HEARD = 16_000;
const ABOUT_VERIFYING = /\bverif(?:y|ication)\b[^.]*\baccount\b|\baccount\b[^.]*\bverif(?:y|ied|ication)\b|\bVALIDATION_REQUIRED\b/i;

/**
 * What agy itself said, for the one thing the adapter takes out of every error and answer (`noLinks`): the page to verify the account at
 * (T-422). It stays in here; only `link` leaves, to where a sign-in keeps it.
 */
export class Heard {
  private words = "";
  private errors = "";
  private readonly pids: number[] = [];

  add(words: string): void {
    this.words = (this.words + words).slice(-HEARD);
  }

  /** Listens to agy's own output, beside the adapter. */
  listen<P extends RpcProcess>(proc: P): P {
    const pid = (proc as { pid?: number }).pid;
    if (pid) this.pids.push(pid);
    let rest = "";
    proc.stdout?.on("data", (chunk: Buffer | string) => {
      const lines = (rest + chunk.toString()).split("\n");
      rest = lines.pop()!.slice(-HEARD * 4);
      for (const l of lines) this.line(l);
    });
    return proc;
  }

  private line(l: string): void {
    let m: { error?: unknown; params?: { update?: { sessionUpdate?: unknown; content?: { text?: unknown } } } };
    try {
      m = JSON.parse(l) as typeof m;
    } catch {
      return;
    }
    const u = m.params?.update;
    // An answer comes in pieces, the link with it.
    if (u?.sessionUpdate === "agent_message_chunk" && typeof u.content?.text === "string") this.add(u.content.text);
    else if (m.error) {
      const said = strings(m.error).join("\n");
      this.errors = (this.errors + said).slice(-HEARD);
      this.add(`\n${said}\n`);
    }
  }

  /**
   * It speaks of verifying the account, in whatever words: that counts here, where the account was just signed in to. In an error, in a
   * `⚠` line of an answer, or in what its log says of the account; an answer that merely talks of it does not.
   */
  async verify(dir: string): Promise<boolean> {
    const warned = this.words.split("\n").filter((l) => l.trimStart().startsWith("⚠"));
    const refused = (await this.logs(dir)).filter((l) => l.includes("Account ineligible:") || demands(l));
    return [this.errors, ...warned, ...refused].some((l) => ABOUT_VERIFYING.test(l));
  }

  /** The lines of agy's own logs, the newest process and line first. */
  private async logs(dir: string): Promise<string[]> {
    const texts = await Promise.all([...this.pids].reverse().map(async (pid) => {
      const file = agyLog(dir, pid);
      return file ? readFile(file, "utf8").catch(() => "") : "";
    }));
    return texts.flatMap((t) => t.split("\n").reverse());
  }

  async link(dir: string): Promise<string | undefined> {
    const said = loginDemand(this.words)?.link;
    if (said) return said;
    for (const l of await this.logs(dir)) {
      const link = loginDemand(l)?.link;
      if (link) return link;
    }
    return undefined;
  }
}

const strings = (v: unknown): string[] => (typeof v === "string" ? [v] : v && typeof v === "object" ? Object.values(v).flatMap(strings) : []);

/** `ask` has to call `over` once nothing of the AI is left, also when it could not ask. */
export async function tryAgy(o: { accountsDir: string; coreAgyDir: string; login: Buffer; backend: (dir: string, heard: Heard) => Backend; ask: (b: Backend, over: () => void) => Promise<unknown> }): Promise<{ check: VerifyCheck; link?: string }> {
  const dir = path.join(o.accountsDir, `${TMP_PREFIX}${randomUUID()}`);
  let over!: () => void;
  const ended = new Promise<void>((r) => (over = r));
  try {
    await mkdir(dir, { recursive: true });
    await new AgySlot(dir).write(o.login);
    // Passed for this version already: no second test question.
    await copyFile(path.join(o.coreAgyDir, STRICT_CHECK_FILE), path.join(dir, STRICT_CHECK_FILE)).catch(() => undefined);
  } catch (e) {
    await removeTemp(dir).catch(() => undefined);
    return { check: { state: "refused", why: "failed", detail: (e as NodeJS.ErrnoException).code ?? "its folder could not be made" } };
  }
  const heard = new Heard();
  const asked = checkAnswers(() => o.ask(o.backend(dir, heard), over)).then(async (said) => {
    const check: VerifyCheck = said.state === "refused" && said.why === "failed" && (await heard.verify(dir).catch(() => false)) ? { state: "refused", why: "verify" } : said;
    const link = check.state === "refused" && (check.why === "verify" || check.why === "login") ? await heard.link(dir).catch(() => undefined) : undefined;
    return { check, ...(link ? { link } : {}) };
  });
  // Its log is in there too.
  void Promise.all([ended, asked]).then(() => removeTemp(dir)).catch(() => undefined);
  return asked;
}
