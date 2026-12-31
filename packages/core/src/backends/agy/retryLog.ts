// Why agy keeps silent: it retries a refused model call by itself (Google's 503 "No capacity available", up to
// a minute apart) and says so only in its own log, `<agy folder>/antigravity-cli/log/acp-server-<time>-<pid>.log`
// (agy 1.6.0, 2026-12-22). Best effort: another log format only means no reason is found.
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

export interface AgyRetry {
  /** Number of the last refused attempt (1 = the first call). */
  attempt: number;
  /** HTTP status, when the log gives one. */
  code?: number;
  /** What the server said, emails masked. */
  why: string;
  /** Model of a "no capacity" refusal. */
  model?: string;
}

/** The log of agy process `pid` (the newest one: a pid may have been used before). */
export function agyLog(dir: string, pid: number | undefined): string | undefined {
  if (!pid) return undefined;
  try {
    const logs = path.join(dir, "antigravity-cli", "log");
    const name = readdirSync(logs).filter((n) => n.startsWith("acp-server-") && n.endsWith(`-${pid}.log`)).sort().at(-1);
    return name && path.join(logs, name);
  } catch {
    return undefined;
  }
}

/** The last refused model call in the log of agy process `pid`, if any. */
export function lastRetry(dir: string, pid: number | undefined): AgyRetry | undefined {
  return new RetryWatch(dir, pid).last();
}

/** Refusals logged since `mark()`: an older one that agy got past must not count again. */
export class RetryWatch {
  private from = 0;

  constructor(
    private readonly dir: string,
    private readonly pid: number | undefined,
  ) {}

  private read(): Buffer | undefined {
    const file = agyLog(this.dir, this.pid);
    try {
      return file ? readFileSync(file) : undefined;
    } catch {
      return undefined;
    }
  }

  mark(): void {
    this.from = this.read()?.length ?? 0;
  }

  last(): AgyRetry | undefined {
    const log = this.read();
    return log && parseRetry(log.subarray(this.from).toString("utf8"));
  }
}

export function parseRetry(log: string): AgyRetry | undefined {
  const line = log.split(/\r?\n/).filter((l) => /\battempt \d+ failed\b/.test(l)).at(-1);
  if (!line) return undefined;
  const code = line.match(/\bHTTP (\d{3})\b/)?.[1] ?? line.match(/\(code (\d{3})\)/)?.[1];
  // "(transport error (Unavailable, HTTP 503): <what> : UNAVAILABLE (code 503): <what>), retrying in 4s"
  const said = line.match(/\bHTTP \d{3}\): (.+?)(?:: [A-Z_]+ \(code \d{3}\)|\), retrying|$)/)?.[1] ?? line.replace(/^.*?attempt \d+ failed\s*/, "");
  const model = line.match(/[Nn]o capacity available for model ([\w.-]+)/)?.[1];
  return {
    attempt: Number(line.match(/attempt (\d+) failed/)![1]),
    ...(code ? { code: Number(code) } : {}),
    why: said.replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, "<email>").slice(0, 200),
    ...(model ? { model } : {}),
  };
}

/** What to tell the user once Google has refused `attempts` times in a row for lack of servers (agy then waits a minute each time). */
export function noCapacity(r: AgyRetry | undefined, attempts = 2): string | undefined {
  if (!r || r.code !== 503 || r.attempt < attempts) return undefined;
  return `Google has no capacity${r.model ? ` for ${r.model}` : ""} right now (503), so agy cannot answer. This is on Google's side, not your account or quota: try again in a few minutes.`;
}
