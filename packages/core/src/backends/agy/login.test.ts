import { EventEmitter } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { describe, expect, it, vi } from "vitest";
import { unclear } from "../../accounts/login.js";
import { agyAcpLogin } from "./login.js";
import { loginDemand } from "./verify.js";

/** `agy acp` that answers `authenticate` with `answer`. */
function run(answer: object | "never", methods = ["oauth-personal"]) {
  const home = mkdtempSync(path.join(os.tmpdir(), "agy-acp-login-"));
  const asked: Array<{ method: string; params: unknown }> = [];
  const args: unknown[] = [];
  const agy = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(), pid: 7, kill: vi.fn(() => (setTimeout(() => (agy.emit("exit", null), agy.emit("close", null)), 1), true)) });
  agy.stdin.on("data", (d: Buffer) => {
    const m = JSON.parse(d.toString()) as { id: number; method: string; params: unknown };
    asked.push(m);
    const say = (o: object) => agy.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", id: m.id, ...o })}\n`);
    if (m.method === "initialize") say({ result: { authMethods: methods.map((id) => ({ id })) } });
    else if (answer !== "never") say(answer);
  });
  const p = agyAcpLogin({ USERPROFILE: home }, ((...a: unknown[]) => (args.push(...a.slice(0, 2)), agy)) as never);
  let said = "";
  let printed = "";
  p.stderr!.on("data", (d: Buffer) => (said += d));
  p.stdout!.on("data", (d: Buffer) => (printed += d));
  const code = new Promise<number | null>((r) => p.on("exit", r));
  return { home, agy, asked, args, p, code, said: () => said, printed: () => printed };
}

describe("signing in over ACP (T-422)", () => {
  it("asks agy to open the browser and ends well once the login is there; its input stays open meanwhile", async () => {
    const t = run({ result: {} });
    expect(await t.code).toBe(0);
    expect(t.args).toEqual(["agy", ["acp", "--gemini-dir", path.join(t.home, ".gemini")]]);
    expect(t.asked.at(-1)).toMatchObject({ method: "authenticate", params: { methodId: "oauth-personal" } });
    expect(t.agy.stdin.writableEnded).toBe(false);
    expect(t.p.pid).toBe(7);
  });

  it("gives the page that agy opened, which only its log names", async () => {
    const t = run("never");
    const logs = path.join(t.home, ".gemini", "antigravity-cli", "log");
    mkdirSync(logs, { recursive: true });
    writeFileSync(path.join(logs, "acp-server-1-7.log"), "x\nI0101 manager.go:1] Opening browser for Google sign-in: http://127.0.0.1:58576/a?b=1\n");
    await vi.waitFor(() => expect(t.printed()).toBe("http://127.0.0.1:58576/a?b=1\n"));
    t.p.kill();
    expect(await t.code).toBe(1);
    expect(existsSync(t.home)).toBe(true);
  });

  it("ends when Google turned the account down in the browser: agy only logs that and never answers", async () => {
    const attempt = (n: number, end: string) => `I0101 login_telemetry.go:629] [auth-login] attempt=${n} ${end}\n`;
    const refused = "done error_kind=ineligible error_stage=validate failure_kind=ineligible last_step=code_exchanged outcome=error session_mode=loopback";
    const logged = (words: string) => {
      const t = run("never");
      const logs = path.join(t.home, ".gemini", "antigravity-cli", "log");
      mkdirSync(logs, { recursive: true });
      writeFileSync(path.join(logs, "acp-server-1-7.log"), `Opening browser for Google sign-in: http://127.0.0.1:58576/a?b=1\n${words}`);
      return t;
    };
    const t = logged(attempt(1, "step=code_exchanged") + attempt(1, refused));
    expect(await t.code).toBe(1);
    expect(t.said()).toContain("ineligible");
    expect(unclear({ ok: false, reason: "failed", detail: t.said() }), "the command from before is asked why").toBe(true);
    // Another try is under way, or it went well: that is no end.
    const open = [logged(attempt(1, refused) + attempt(2, "step=started")), logged(attempt(1, "done outcome=success"))];
    await new Promise((r) => setTimeout(r, 3_000));
    for (const o of open) {
      expect(o.agy.kill).not.toHaveBeenCalled();
      o.p.kill();
      await o.code;
    }
  });

  it("says what Google said, with what is in the data of the error", async () => {
    const link = "https://accounts.google.com/v3/signin/continue?plt=1";
    const t = run({ error: { code: -32000, message: "Sign-in failed", data: { details: `Verify your account to continue. (${link})` } } });
    expect(await t.code).toBe(1);
    expect(loginDemand(t.said())).toEqual({ link });
  });

  it("an agy without that way to sign in leaves it to the command from before; a No in the browser does not", async () => {
    const detail = async (...a: Parameters<typeof run>) => {
      const t = run(...a);
      await t.code;
      return { ok: false, reason: "failed", detail: t.said().trim() } as const;
    };
    expect(unclear(await detail("never", ["gemini-api-key"]))).toBe(true);
    expect(unclear(await detail({ error: { code: -32601, message: "Method not found" } }))).toBe(true);
    expect(unclear(await detail({ error: { code: -32000, message: "Authentication required" } }))).toBe(true);
    expect(unclear(await detail({ error: { code: -32000, message: "access denied" } }))).toBe(false);
  });

  it("its last words are not lost when it ends by itself, its pipes closed before", async () => {
    const t = run("never");
    t.agy.stderr.write("flag provided but not defined: -x\n");
    await new Promise((r) => setTimeout(r, 5));
    t.agy.emit("exit", 2);
    t.agy.emit("close", 2);
    expect(await t.code).toBe(1);
    expect(t.said()).toContain("flag provided but not defined");
  });
});
