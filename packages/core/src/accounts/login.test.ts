import { EventEmitter } from "node:events";
import { mkdtemp, readdir, rm, writeFile, mkdir } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { spawn } from "node:child_process";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loginDemand } from "../backends/agy/verify.js";
import { defaultLoginSpawn, lastWords, loginUrl, runLogin, sweepTempLogins, type LoginSpawn } from "./login.js";

vi.mock("node:child_process", async (real) => ({ ...(await real<object>()), spawn: vi.fn() }));

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "login-"));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

class FakeLogin extends EventEmitter {
  stdout = new PassThrough();
  stderr = new PassThrough();
  pid = 99;
  kill = vi.fn(() => this.emit("exit", null));
}

/** A fake `codex login`: prints a URL, then (optionally) writes auth.json in $CODEX_HOME and exits. */
function fake(o: { write?: boolean; code?: number; hang?: boolean }): { spawn: LoginSpawn; homes: string[]; procs: FakeLogin[] } {
  const homes: string[] = [];
  const procs: FakeLogin[] = [];
  const spawn: LoginSpawn = (_cli, env) => {
    const p = new FakeLogin();
    procs.push(p);
    const home = env.CODEX_HOME!;
    homes.push(home);
    setTimeout(async () => {
      p.stdout.write("Starting local login server on http://localhost:1455.\nNavigate to this URL to authenticate: https://auth.openai.com/oauth/authorize?x=1&y=2\n");
      if (o.hang) return;
      if (o.write) await writeFile(path.join(home, "auth.json"), '{"tokens":{}}');
      p.emit("exit", o.code ?? 0);
    }, 5);
    return p;
  };
  return { spawn, homes, procs };
}

const base = (spawnFn: LoginSpawn, onUrl = vi.fn()) => ({ cli: "codex", accountsDir: dir, homeVar: "CODEX_HOME", fileName: "auth.json", env: {}, spawnFn, onUrl });

describe("defaultLoginSpawn", () => {
  it("signs in to agy with `agy login`: it alone names the page to verify at after one choice (T-425)", () => {
    defaultLoginSpawn("agy", { USERPROFILE: dir });
    expect(vi.mocked(spawn).mock.calls.map((c) => c.slice(0, 2))).toEqual([["agy", ["login"]]]);
  });
});

describe("runLogin", () => {
  it("logs in inside an empty temp folder, reports the URL, returns the file and removes the folder", async () => {
    const f = fake({ write: true });
    const onUrl = vi.fn();
    const out = await runLogin(base(f.spawn, onUrl)).done;
    expect(out).toEqual({ ok: true, data: Buffer.from('{"tokens":{}}') });
    expect(onUrl).toHaveBeenCalledWith("https://auth.openai.com/oauth/authorize?x=1&y=2");
    expect(path.dirname(f.homes[0]!)).toBe(dir);
    expect(await readdir(dir)).toEqual([]);
  });

  it("a failed login reports failed and still removes the folder", async () => {
    const out = await runLogin(base(fake({ code: 1 }).spawn)).done;
    expect(out).toMatchObject({ ok: false, reason: "failed" });
    expect(await readdir(dir)).toEqual([]);
  });

  it("exit 0 without a login file is a failure", async () => {
    const out = await runLogin(base(fake({}).spawn)).done;
    expect(out).toMatchObject({ ok: false, reason: "failed" });
  });

  it("cancel and timeout stop the process", async () => {
    const f = fake({ hang: true });
    const run = runLogin(base(f.spawn));
    await new Promise((r) => setTimeout(r, 30));
    run.cancel();
    expect(await run.done).toMatchObject({ ok: false, reason: "cancelled" });
    expect(f.procs[0]!.kill).toHaveBeenCalled();
    const t = await runLogin({ ...base(fake({ hang: true }).spawn), timeoutMs: 30 }).done;
    expect(t).toMatchObject({ ok: false, reason: "timeout" });
    expect(await readdir(dir)).toEqual([]);
  });

  it("cancel kills the process tree before the temp folder goes, and later output is ignored", async () => {
    const f = fake({ hang: true });
    const onUrl = vi.fn();
    let left: string[] = [];
    const kill = vi.fn(async () => {
      await new Promise((r) => setTimeout(r, 20));
      left = await readdir(dir);
    });
    const run = runLogin({ ...base(f.spawn, onUrl), kill });
    await vi.waitFor(() => expect(f.procs).toHaveLength(1));
    run.cancel();
    expect(await run.done).toEqual({ ok: false, reason: "cancelled" });
    expect(kill).toHaveBeenCalledWith(99);
    expect(left).toHaveLength(1);
    expect(await readdir(dir)).toEqual([]);
    onUrl.mockClear();
    f.procs[0]!.stdout.write("https://auth.openai.com/late \n");
    await new Promise((r) => setTimeout(r, 20));
    expect(onUrl).not.toHaveBeenCalled();
  });

  it("makes the folder of the login file first, and tells what the CLI said when it fails", async () => {
    let there = false;
    const said = (text: string): LoginSpawn => (_cli, env) => {
      const p = new FakeLogin();
      setTimeout(async () => {
        there = (await readdir(path.join(env.USERPROFILE!, ".gemini", "sub")).catch(() => null)) !== null;
        p.stderr.write(text);
        setTimeout(() => p.emit("exit", 1), 5);
      }, 2);
      return p;
    };
    const agy = { cli: "agy", homeVar: "USERPROFILE", fileName: path.join(".gemini", "sub", "token") };
    const denied = await runLogin({ ...base(said("Waiting...\nError: account a.b@x.com is not eligible\n")), ...agy }).done;
    expect(there).toBe(true);
    expect(denied).toEqual({ ok: false, reason: "failed", detail: "Error: account <email> is not eligible" });
    expect(await runLogin({ ...base(said("Error: login timed out after 5m0s; try again\n")), ...agy }).done).toMatchObject({ reason: "timeout" });
  });

  describe("when the provider wants the account verified (T-421)", () => {
    // What agy 1.6.7 printed (2027-01-01); the link is made up.
    const LINK = "https://accounts.google.com/v3/signin/continue?plt=SECRET&x=1";
    const DEMAND = `Error: Account verification is required for your personal Antigravity plan. Verify your account to continue.Alternatively, select another available plan, or try signing in with a different personal Google account. (${LINK})\n`;
    const says = (chunks: string[], late = 0): LoginSpawn => () => {
      const p = new FakeLogin();
      setTimeout(() => {
        const print = () => chunks.forEach((c) => p.stderr.write(c));
        if (!late) print();
        p.emit("exit", 1);
        if (late) setTimeout(() => (print(), p.stderr.end(), p.stdout.end()), late);
      }, 2);
      return p;
    };
    const login = (spawnFn: LoginSpawn, onUrl = vi.fn()) => runLogin({ ...base(spawnFn, onUrl), cli: "agy", homeVar: "USERPROFILE", demand: loginDemand }).done;

    it("gives the page for it, also from words that come in pieces or after the exit", async () => {
      const want = { ok: false, reason: "verify", link: LINK };
      const onUrl = vi.fn();
      const signIn = "https://accounts.google.com/o/oauth2/auth?x=1";
      expect(await login(says([`Open: ${signIn} \n`, DEMAND]), onUrl)).toEqual(want);
      expect(onUrl.mock.calls).toEqual([[signIn]]);
      onUrl.mockClear();
      expect(await login(says(DEMAND.match(/.{1,7}|\n/g)!), onUrl)).toEqual(want);
      expect(onUrl, "that page is no sign-in link").not.toHaveBeenCalled();
      expect(await login(says([DEMAND], 20))).toEqual(want);
      expect(await login(says([`Please verify your account in your browser to continue:\n  ${LINK}\n`]))).toEqual(want);
      expect(await readdir(dir)).toEqual([]);
    });

    it("a login that was saved all the same is kept", async () => {
      const spawn: LoginSpawn = (_cli, env) => {
        const p = new FakeLogin();
        setTimeout(async () => {
          await writeFile(path.join(env.USERPROFILE!, "auth2.json"), "saved");
          p.stderr.end(DEMAND);
          p.stdout.end();
          p.emit("exit", 1);
        }, 2);
        return p;
      };
      expect(await runLogin({ ...base(spawn), cli: "agy", homeVar: "USERPROFILE", demand: loginDemand, otherFiles: ["auth2.json"] }).done).toEqual({ ok: true, data: Buffer.from("saved") });
    });

    it("a link anywhere else is not taken; another error stays one", async () => {
      for (const bad of ["https://accounts.google.com.evil.example/x", "https://accounts.google.com@evil.example/", "https://evil.example/accounts.google.com", "http://accounts.google.com/x", "https://accounts.google.com:8443/x"])
        expect(await login(says([DEMAND.replace(LINK, bad)])), bad).toEqual({ ok: false, reason: "verify" });
      expect(await login(says(["Error: account verification service is down (https://accounts.google.com/x?t=1)\n"]))).toMatchObject({ reason: "failed" });
    });
  });

  it("the CLI's words never carry a token, code or email", () => {
    const secret = "ya29.a0AfB_byC1234567890abcdefghijklmnop";
    const out = lastWords(`Error: exchange failed for me@x.co at https://o.example/cb?code=4/0AbCdEfGhIjKlMnOpQrSt&state=zz token ${secret}`)!;
    expect(out).toContain("exchange failed");
    for (const s of [secret, "AfB_by", "me@x.co", "code=", "0AbCdEf"]) expect(out).not.toContain(s);
    expect(lastWords("")).toBeUndefined();
  });

  it("a missing CLI is not_found", async () => {
    const spawn: LoginSpawn = () => {
      const p = new FakeLogin();
      setTimeout(() => p.emit("error", Object.assign(new Error("spawn codex ENOENT"), { code: "ENOENT" })), 1);
      return p;
    };
    expect(await runLogin(base(spawn)).done).toMatchObject({ ok: false, reason: "not_found" });
  });
});

describe("login helpers", () => {
  it("loginUrl finds the first https link", () => {
    expect(loginUrl("go to http://localhost:1 or https://a.b/c?d=1 now")).toBe("https://a.b/c?d=1");
    expect(loginUrl("nothing")).toBeUndefined();
    expect(loginUrl("http://127.0.0.1:5/x")).toBe("http://127.0.0.1:5/x");
  });

  it("sweepTempLogins removes leftover temp folders only", async () => {
    await mkdir(path.join(dir, "tmp-abc"));
    await writeFile(path.join(dir, "tmp-abc", "auth.json"), "x");
    await mkdir(path.join(dir, "codex"));
    await sweepTempLogins(dir);
    expect(await readdir(dir)).toEqual(["codex"]);
  });
});
