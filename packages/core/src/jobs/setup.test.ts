// Installing the sandbox and signing AIs in there (T-286), with the fake sandbox: the programs of the three AIs are scripts that
// print what the real ones printed on 2026-12-27, wait on a port and hear from the "browser" of the test.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { AGY_TOKEN_FILE } from "../backends/agy/account.js";
import type { JobCli } from "./ai.js";
import { type AiTurn, done, git, IDLE_CLAUDE, order, over, refusal, until, world } from "./jobs.testkit.js";
import type { Jobs, JobsOptions } from "./runner.js";
import { findInstaller } from "./sandbox.js";
import { installUnderWay } from "./setup.js";
import { signIn, signInPage } from "./signIn.js";
import type { SetupState } from "./types.js";

vi.setConfig({ testTimeout: 150_000 });

type World = ReturnType<typeof world>;
const PAGE: Record<JobCli, string> = { claude: "https://claude.com/cai/oauth/authorize?code=true&client_id=c", codex: "https://auth.openai.com/oauth/authorize?response_type=code&client_id=c", agy: "https://accounts.google.com/o/oauth2/auth?client_id=c" };
const link = (cli: JobCli, back = "http://localhost:50123/callback") => `${PAGE[cli]}&redirect_uri=${encodeURIComponent(back)}&state=STATE-of-this-sign-in`;

/** `<ai>.exe` as it signs in: the page comes back to its own port with a code, or with an error. */
function signsIn(w: World, cli: JobCli, o: { silent?: true } = {}): void {
  const root = JSON.stringify(w.f.root);
  writeFileSync(
    path.join(w.f.root, `${cli}.mjs`),
    `import http from "node:http";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
const out = path.join(${root}, "signed-out");
if (process.argv.includes("status")) { console.log(existsSync(out) ? "Not logged in" : "Logged in using ChatGPT"); process.exit(0); }
if (!process.argv.includes("login")) { ${cli === "claude" ? IDLE_CLAUDE.replace(/import .*\n/g, "") : ""} }
else {
  const server = http.createServer((q, r) => {
    const code = new URL(q.url, "http://x").searchParams.get("code");
    r.setHeader("connection", "close");
    // The browser gets its answer before the program is gone.
    r.end("You can close this window", async () => {
      await new Promise((ok) => setTimeout(ok, 150));
      if (!code) { console.error("Error logging in: Sign-in failed: access_denied for me@example.com, token abcdefghijklmnopqrstuvwxyz0123456789"); process.exit(1); }
      rmSync(out, { force: true });
      ${cli === "agy" ? `const f = path.join(${root}, "home", ".gemini", ${JSON.stringify(AGY_TOKEN_FILE)}); mkdirSync(path.dirname(f), { recursive: true }); writeFileSync(f, "token");` : ""}
      process.exit(0);
    });
  });
  server.listen(0, "127.0.0.1", () => {
    const page = ${JSON.stringify(PAGE[cli])} + "&redirect_uri=" + encodeURIComponent("http://localhost:" + server.address().port + "/callback") + "&state=STATE-of-this-sign-in";
    if (${o.silent === true}) return console.log("Paste code here if prompted > ");
    if (${cli === "claude"}) {
      console.log("Opening browser to sign in…\\nIf the browser didn't open, visit:\\nhttps://claude.ai/oauth/authorize?code=true&redirect_uri=https%3A%2F%2Fplatform.claude.com%2Foauth%2Fcode%2Fcallback");
      spawn('"' + process.env.BROWSER + '" "' + page + '"', { shell: true, windowsHide: true });
    } else console.log("Open this page:\\n\\n  " + page + "\\n\\nWaiting…");
  });
}
`,
  );
}

const news = (jobs: Jobs) => {
  const seen: SetupState[] = [];
  jobs.setup.state((m, p) => m === "sandbox.changed" && seen.push(p as SetupState));
  return seen;
};
const page = async (jobs: Jobs): Promise<URL> => {
  await until(() => jobs.setup.state().now?.url !== undefined || jobs.setup.state().now === null);
  const { now, last } = jobs.setup.state();
  if (!now?.url) throw new Error(`no page: ${JSON.stringify(last)}`);
  return new URL(now.url);
};
const answer = async (p: URL, with_: Record<string, string>) => {
  const back = new URL(p.searchParams.get("redirect_uri")!.replace("localhost", "127.0.0.1"));
  for (const [k, v] of Object.entries(with_)) back.searchParams.set(k, v);
  await fetch(back);
};
const finished = async (jobs: Jobs) => {
  await until(() => jobs.setup.state().now === null);
  return jobs.setup.state().last;
};
const make = (w: World, over: Partial<JobsOptions> = {}) => w.make([(t: AiTurn) => (t.write("a.txt", "two\n"), done())], over).jobs;
const signedOut = (w: World) => writeFileSync(path.join(w.f.root, "signed-out"), "");
/** Every text file below a folder of the core, for what must not be there. */
const textIn = (dir: string): string => readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => readFileSync(path.join(e.parentPath, e.name), "utf8")).join("\n");

describe("the sign-in page", () => {
  it("is one of the AI's maker that comes back to this PC, once it is there whole", () => {
    for (const cli of ["claude", "codex", "agy"] as const) expect(signInPage(cli, `Open:\n${link(cli)}\n`)).toBe(link(cli));
    expect(signInPage("codex", link("codex")), "the rest may still come").toBeUndefined();
    expect(signInPage("claude", `"${link("claude")}"\r\n`), "in quotes").toBe(link("claude"));
    const no = {
      "a code to paste": link("claude", "https://platform.claude.com/oauth/code/callback"),
      "another site": link("claude").replace("claude.com", "claude.com.evil.example"),
      "the page of another AI": link("codex"),
      "another PC": link("claude", "http://192.168.1.5:80/callback"),
      "a name in front": link("claude").replace("https://", "https://claude.com@"),
      "no address to come back to": PAGE.claude,
      "not https": link("claude").replace("https://claude", "http://claude"),
    };
    for (const [why, l] of Object.entries(no)) expect(signInPage("claude", `${l}\n`), why).toBeUndefined();
  });
});

describe.concurrent("signing in inside the sandbox", () => {
  it.each(["claude", "codex", "agy"] as const)("%s: opens a page, hears from the browser itself, and a job can start", async (cli) => {
    const w = world();
    signedOut(w);
    signsIn(w, cli);
    const jobs = make(w);
    expect(await jobs.check(w.root, cli)).toMatchObject({ ready: false, problems: [{ code: "ai_signed_out", fix: "sign_in" }] });
    expect(jobs.setup.state(), "looking starts nothing").toMatchObject({ now: null, last: null });
    const seen = news(jobs);
    expect(await jobs.setup.signIn(cli)).toMatchObject({ now: { kind: "sign_in", cli }, last: null });
    const p = await page(jobs);
    expect(p.href).toContain(PAGE[cli]);

    expect(await jobs.check(w.root, cli), "it has the sandbox").toMatchObject({ ready: false, problems: [{ code: "busy", message: expect.stringContaining("signing in to") as string }] });
    expect(await refusal(jobs.start({ ...order(w.root), cli }))).toEqual(["busy"]);
    expect(await refusal(jobs.setup.signIn("claude"))).toEqual(["busy"]);
    expect(await refusal(jobs.setup.install())).toEqual(["busy"]);

    await answer(p, { code: "THE-CODE", state: "x" });
    expect(await finished(jobs)).toMatchObject({ kind: "sign_in", cli, ok: true });
    expect(seen.at(-1)!.now).toBeNull();
    expect(await jobs.check(w.root, cli)).toMatchObject({ ready: true, problems: [] });

    const run = w.f.calls().find((c) => c.what === "run" && c.command!.includes("login") && !c.command!.includes("status"))!;
    expect(run).toMatchObject({ serve: true, env: { HTTPS_PROXY: expect.stringContaining("127.0.0.1") as string } });
    expect(readdirSync(path.join(w.f.root, "tmp")).filter((n) => n.startsWith("sign-in-")), "the link was in a file for a moment").toEqual([]);
    const audit = () => readFileSync(path.join(w.f.dataDir, "audit.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l) as { kind: string; detail: unknown });
    await vi.waitFor(() => expect(audit().filter((a) => a.kind === "sandbox.sign_in").map((a) => a.detail)).toEqual([{ step: "start", cli }, { step: "done", cli }]), { timeout: 10_000 });
    for (const no of ["STATE-of-this", "THE-CODE", "oauth"]) expect(textIn(w.f.dataDir), no).not.toContain(no);
  });

  it("can be called off, and tried again", async () => {
    const w = world();
    signsIn(w, "codex");
    const jobs = make(w);
    expect(jobs.setup.cancel()).toEqual({ cancelled: false });
    await jobs.setup.signIn("codex");
    await page(jobs);
    expect(jobs.setup.cancel()).toEqual({ cancelled: true });
    expect(await finished(jobs)).toEqual({ kind: "sign_in", cli: "codex", ok: false, reason: "cancelled", at: expect.any(String) as string });
    expect(readdirSync(path.join(w.f.root, "pids")).length, "its processes are over").toBeLessThan(2);
    await jobs.setup.signIn("codex");
    expect(jobs.setup.cancel(), "before there is a page").toEqual({ cancelled: true });
    expect(await finished(jobs)).toMatchObject({ reason: "cancelled" });
    await jobs.setup.signIn("codex");
    await answer(await page(jobs), { code: "c" });
    expect(await finished(jobs)).toMatchObject({ ok: true });
  });

  it("starts nothing when it was called off while it got ready", async () => {
    const w = world();
    signsIn(w, "claude");
    let off = false;
    const end = signIn("claude", w.f.sandbox, {}, () => {}, { linkMs: 3000 }, () => off).catch((e: unknown) => String(e));
    off = true;
    await end;
    expect(w.f.calls().filter((c) => c.what === "run")).toEqual([]);
  });

  it("ends by itself when nobody signs in, or when there is no page to open", async () => {
    const w = world();
    signsIn(w, "codex");
    const slow = make(w, { setupLimits: { totalMs: 6000 } });
    await slow.setup.signIn("codex");
    expect(await finished(slow)).toMatchObject({ ok: false, reason: "timeout" });
    signsIn(w, "claude", { silent: true });
    const mute = make(w, { setupLimits: { linkMs: 4000 } });
    await mute.setup.signIn("claude");
    expect(await finished(mute)).toMatchObject({ ok: false, reason: "no_link", detail: expect.stringContaining("Paste code") as string });
  });

  it("says why it failed, without what is private in it", async () => {
    const w = world();
    signsIn(w, "agy");
    const jobs = make(w);
    await jobs.setup.signIn("agy");
    await answer(await page(jobs), { error: "access_denied" });
    const end = await finished(jobs);
    expect(end).toMatchObject({ ok: false, reason: "failed", detail: expect.stringContaining("Sign-in failed: access_denied") as string });
    expect(end!.detail).not.toMatch(/me@example|abcdefghij/);
    w.f.behave({ run: { code: 23526, match: "login" } });
    await jobs.setup.signIn("agy");
    expect(await finished(jobs)).toMatchObject({ ok: false, reason: "sandbox", detail: expect.stringContaining("drive E:") as string });
    w.f.behave({ stop: { code: 3 } });
    await jobs.setup.signIn("agy");
    expect(await finished(jobs), "something is left that could listen there").toMatchObject({ ok: false, reason: "sandbox" });
    expect((await jobs.check(w.root)).problems, "the sandbox is free again").toEqual([]);
  });

  it("does not take the sandbox from a job that runs", async () => {
    const w = world();
    let go!: () => void;
    const held = new Promise<void>((r) => (go = r));
    let working = false;
    const { jobs } = w.make([async (t: AiTurn) => ((working = true), t.write("a.txt", "two\n"), await held, done())]);
    const { id } = await jobs.start(order(w.root));
    await until(() => working);
    const before = w.f.calls().length;
    expect(await refusal(jobs.setup.signIn("claude"))).toEqual(["busy"]);
    expect(await refusal(jobs.setup.install())).toEqual(["busy"]);
    expect(w.f.calls().length, "nothing was started or stopped").toBe(before);
    expect(jobs.setup.state()).toMatchObject({ now: null, last: null });
    go();
    expect(await over(jobs, id)).toMatchObject({ state: "done" });
  });

  it("lets a job go on that paused because the AI was signed out: its files and conversation are still there", async () => {
    const w = world();
    signsIn(w, "claude");
    let out = true;
    const { jobs } = w.make([(t: AiTurn) => (t.write("a.txt", "half\n"), out ? { words: "Please run /login", error: "authentication_failed" } : (t.write("b.txt", "rest\n"), done()))]);
    const { id } = await jobs.start(order(w.root));
    expect(await over(jobs, id)).toMatchObject({ state: "needs_you", reason: "auth", paused: true });
    await jobs.setup.signIn("claude");
    await answer(await page(jobs), { code: "c" });
    expect(await finished(jobs)).toMatchObject({ ok: true });
    expect(jobs.list()[0]).toMatchObject({ paused: true, in_sandbox: true });
    out = false;
    await jobs.resume(id);
    expect(await over(jobs, id)).toMatchObject({ state: "done" });
    expect(git(w.root, "show", `refs/silence/jobs/${id}:a.txt`)).toBe("half");
  });

  it("ends with Studio", async () => {
    const w = world();
    signsIn(w, "codex");
    const jobs = make(w);
    await jobs.setup.signIn("codex");
    const p = await page(jobs);
    await jobs.shutdown();
    await vi.waitFor(() => expect(answer(p, { code: "c" })).rejects.toThrow(), { timeout: 10_000 });
    await expect(jobs.setup.signIn("codex")).rejects.toThrow("closing");
  });
});

describe.concurrent("installing the sandbox", () => {
  const user = (w: World) => path.join(w.f.base, "user");
  const install = async (jobs: Jobs) => {
    await jobs.setup.install();
    return finished(jobs);
  };

  it("shows how far it is, and then a job can start", async () => {
    const w = world();
    const go = path.join(w.f.root, "go");
    w.f.behave({ status: { state: "not_installed" }, install: { events: [{ event: "step", step: "account" }, { event: "note", text: "x" }, { event: "step", step: "drives" }, { event: "walk", place: "D:\\", seen: 120_000, seconds: 9 }], until: "go", ready: true } });
    const jobs = make(w);
    expect(await jobs.check(w.root)).toMatchObject({ ready: false, problems: [{ code: "sandbox_missing", fix: "install" }] });
    expect(await jobs.sandboxProblem()).toMatchObject({ code: "sandbox_missing", fix: "install" });
    expect(w.f.calls().some((c) => c.what === "install"), "only the user starts it").toBe(false);
    const seen = news(jobs);
    const begun = await jobs.setup.install();
    expect(begun).toMatchObject({ now: { kind: "install" }, program: process.execPath });
    expect(begun.now!.step, "Windows still asks").toBeUndefined();
    await until(() => jobs.setup.state().now?.seen !== undefined);
    expect(jobs.setup.state().now).toMatchObject({ kind: "install", step: "drives", place: "D:\\", seen: 120_000 });
    expect(await jobs.check(w.root)).toMatchObject({ problems: [{ code: "busy", message: "the sandbox is being installed" }] });
    expect(await jobs.sandboxProblem()).toBeNull();
    expect(jobs.setup.cancel(), "its administrator side is not ours to end").toEqual({ cancelled: false });
    await jobs.setup.install(); // a second click
    writeFileSync(go, "");
    expect(await finished(jobs)).toMatchObject({ kind: "install", ok: true });
    expect(seen.map((s) => s.now?.step)).toEqual([undefined, "account", "drives", "drives", undefined]);
    expect(await jobs.check(w.root)).toMatchObject({ ready: true });
    const calls = w.f.calls().filter((c) => c.what === "install") as Array<{ args?: string[] }>;
    expect(calls.map((c) => c.args)).toEqual([["--read", w.f.gitDir]]);
  });

  it("finds the sandbox after the very first installation, which leaves no program in its folder", async () => {
    const w = world();
    signsIn(w, "codex");
    const built = path.join(w.f.base, "silence-sandbox.exe");
    writeFileSync(built, "x");
    w.f.behave({ status: { state: "not_installed" } });
    const jobs = make(w, { sandbox: { command: w.f.command, root: w.f.root, gitDir: w.f.gitDir, userDir: user(w), others: [built] } });
    expect(await jobs.check(w.root)).toMatchObject({ problems: [{ code: "sandbox_missing", fix: "install" }] });
    expect(await install(jobs)).toMatchObject({ ok: true });
    expect(existsSync(path.join(w.f.root, "bin")), "as the real one").toBe(false);
    expect(await jobs.check(w.root)).toMatchObject({ ready: true, problems: [] });
    await jobs.setup.signIn("codex");
    await answer(await page(jobs), { code: "c" });
    expect(await finished(jobs)).toMatchObject({ ok: true });
    expect(jobs.setup.state().program, "the installed one from now on").toBe(path.join(w.f.root, "bin", "silence-sandbox-1-1.exe"));
  });

  it("goes on after it was cut off, with the folders it was told to keep readable", async () => {
    const w = world();
    mkdirSync(user(w), { recursive: true });
    writeFileSync(path.join(user(w), "state.json"), JSON.stringify({ readable: [w.root, "Z:\\gone"] }));
    w.f.behave({ status: { state: "incomplete", step: "drives" } });
    const jobs = make(w);
    expect(await jobs.check(w.root)).toMatchObject({ problems: [{ code: "sandbox_broken", fix: "finish", message: expect.stringContaining('stopped at "drives"') as string }] });
    await install(jobs);
    expect((w.f.calls().find((c) => c.what === "install") as { args?: string[] }).args).toEqual(["--read", w.root, "--read", w.f.gitDir]);
    w.f.behave({ status: { state: "broken", problems: ["drive E: is open"] } });
    expect((await jobs.check(w.root)).problems[0]).toEqual({ code: "sandbox_broken", fix: "repair", message: "drive E: is open" });
  });

  it("says when the user said no, when it failed and when it stopped, and can be tried again", async () => {
    const w = world();
    const jobs = make(w);
    const step = { event: "step", step: "account" };
    const as = async (i: Record<string, unknown>) => {
      w.f.behave({ install: i });
      const { at: _at, kind: _k, ...end } = (await install(jobs))!;
      return end;
    };
    expect(await as({ stderr: "silence-sandbox: the Windows prompt was refused, or the program could not start as administrator: The operation was canceled by the user. (0x800704C7)", code: 1 })).toEqual({ ok: false, reason: "refused" });
    expect(await as({ stderr: "silence-sandbox: no folder D:\\Git", code: 1 })).toEqual({ ok: false, reason: "failed", detail: "no folder D:\\Git" });
    expect(await as({ events: [step, { event: "failed", text: "could not close 2 place(s)" }], code: 1 })).toEqual({ ok: false, reason: "failed", detail: "could not close 2 place(s)" });
    expect(await as({ events: [{ event: "failed", text: "the prompt was answered with another Windows account; use the account that runs Studio" }], code: 1 })).toMatchObject({ reason: "other_account" });
    expect(await as({ events: [step], code: 1 })).toEqual({ ok: false, reason: "interrupted" });
    expect(await as({ events: [step, { event: "done", seconds: 2 }] })).toEqual({ ok: true });
    const audit = () => readFileSync(path.join(w.f.dataDir, "audit.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l) as { detail: { step: string; reason?: string } });
    // Written behind the answer.
    await vi.waitFor(() => expect(audit().filter((a) => a.detail.step !== "start").map((a) => a.detail.reason ?? "done")).toEqual(["refused", "failed", "failed", "other_account", "interrupted", "done"]), { timeout: 10_000 });
  });

  it("finds one that went on without its Studio, instead of beginning a second", async () => {
    const w = world();
    const file = path.join(user(w), "progress-123.jsonl");
    mkdirSync(user(w), { recursive: true });
    writeFileSync(file, '{"event":"step","step":"drives"}\n{"event":"walk","place":"D:\\\\","seen":5,"seconds":3}\n{"event":"wa');
    w.f.behave({ status: { state: "incomplete", step: "drives" } });
    const jobs = make(w, { setupLimits: { followMs: 20 } });
    expect((await jobs.check(w.root)).problems).toEqual([{ code: "busy", message: "the sandbox is being installed" }]);
    await until(() => jobs.setup.state().now?.seen === 5);
    // It holds the sandbox like one that was begun here.
    expect(await refusal(jobs.start(order(w.root)))).toEqual(["busy"]);
    expect(await refusal(jobs.setup.signIn("codex"))).toEqual(["busy"]);
    expect(jobs.setup.state().now).toMatchObject({ kind: "install", seen: 5 });
    await jobs.setup.install();
    expect(w.f.calls().some((c) => c.what === "install")).toBe(false);
    writeFileSync(file, `${readFileSync(file, "utf8")}lk","place":"D:\\\\","seen":9,"seconds":6}\n{"event":"done","seconds":7}\n`);
    expect(await finished(jobs)).toMatchObject({ kind: "install", ok: true });
    expect(existsSync(file)).toBe(false);
  });

  it("does not wait for one that is over or long silent", () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "setup-"));
    const file = path.join(dir, "progress-1.jsonl");
    expect(installUnderWay(path.join(dir, "none"))).toBeNull();
    writeFileSync(file, '{"event":"step","step":"account"}\n');
    expect(installUnderWay(dir)).toBe(file);
    utimesSync(file, new Date(Date.now() - 600_000), new Date(Date.now() - 600_000));
    expect(installUnderWay(dir)).toBeNull();
    writeFileSync(file, '{"event":"step","step":"account"}\n{"event":"failed","text":"no"}\n');
    expect(installUnderWay(dir)).toBeNull();
  });

  it("runs the installed program before one that was built here", () => {
    const d = mkdtempSync(path.join(os.tmpdir(), "installer-"));
    const built = path.join(d, "silence-sandbox.exe");
    expect(findInstaller(d, ["silence-sandbox.exe", built])).toBeNull();
    writeFileSync(built, "x");
    expect(findInstaller(d, ["silence-sandbox.exe", built])).toBe(built);
    mkdirSync(path.join(d, "bin"));
    writeFileSync(path.join(d, "bin", "silence-sandbox-10-20.exe"), "x");
    expect(findInstaller(d, [built])).toBe(path.join(d, "bin", "silence-sandbox-10-20.exe"));
    rmSync(d, { recursive: true });
  });
});
