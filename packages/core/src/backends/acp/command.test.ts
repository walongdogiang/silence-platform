// Real processes: what Windows does with a name, a folder and a tree of processes is not something a fake can tell.
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { RpcPeer } from "../shared/jsonRpc.js";
import { acpEnv, type AcpProcess, findProgram, startProgram } from "./command.js";

const WIN = process.platform === "win32";
const root = mkdtempSync(path.join(os.tmpdir(), "acp-command-"));
const bin = path.join(root, "my bin & co");
const repo = path.join(root, "repo");
mkdirSync(bin);
mkdirSync(repo);
afterAll(() => {
  try {
    rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  } catch {
    /* temp folder: best effort */
  }
});

/** The environment of a user, without what Claude's app sets for its own children: that would hide the hole the first test is about. */
const env: NodeJS.ProcessEnv = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(PATH|NoDefaultCurrentDirectoryInExePath)$/i.test(k)));
env.PATH = [".", "", bin, path.dirname(process.execPath), process.env.PATH ?? process.env.Path].join(path.delimiter);

/** A command as npm puts it into `PATH`: on Windows a `.cmd` that looks for `node` by its name. */
function shim(dir: string, name: string, script: string): void {
  writeFileSync(path.join(dir, `${name}.mjs`), script);
  if (WIN) writeFileSync(path.join(dir, `${name}.cmd`), `@echo off\r\nnode "%~dp0${name}.mjs" %*\r\n`);
  else {
    writeFileSync(path.join(dir, name), `#!/bin/sh\nexec node "$(dirname "$0")/${name}.mjs" "$@"\n`);
    chmodSync(path.join(dir, name), 0o755);
  }
}

const output = (p: AcpProcess) =>
  new Promise<string>((resolve) => {
    let out = "";
    p.proc.stdout.on("data", (c) => (out += String(c)));
    p.proc.stdout.on("end", () => resolve(out.trim()));
  });
const until = async (ok: () => boolean, ms = 10_000) => {
  for (const end = Date.now() + ms; !ok(); ) {
    if (Date.now() > end) throw new Error("timed out");
    await new Promise((r) => setTimeout(r, 25));
  }
};
const lives = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

shim(bin, "myai", `console.log(JSON.stringify({ args: process.argv.slice(2), cwd: process.cwd() }));`);

describe("finding the program (T-367.5)", () => {
  it("looks in PATH alone, never in the repository", async () => {
    writeFileSync(path.join(repo, WIN ? "myai.cmd" : "myai"), "echo HIJACKED");
    writeFileSync(path.join(repo, WIN ? "onlyrepo.cmd" : "onlyrepo"), "echo HIJACKED");
    if (!WIN) for (const f of ["myai", "onlyrepo"]) chmodSync(path.join(repo, f), 0o755);
    const back = process.cwd();
    process.chdir(repo);
    try {
      expect(await findProgram("myai", env)).toBe(path.join(bin, WIN ? "myai.cmd" : "myai"));
      for (const name of ["onlyrepo", "./onlyrepo", ".\\onlyrepo.cmd", "", " ", "no-such-program-5ilence"]) expect(await findProgram(name, env), name).toBeUndefined();
    } finally {
      process.chdir(back);
    }
    const full = path.join(bin, WIN ? "myai.cmd" : "myai");
    expect(await findProgram(full, env)).toBe(full);
    expect(await findProgram(path.join(bin, "gone"), env)).toBeUndefined();
    expect(await findProgram(bin, env)).toBeUndefined();
  });

  it("keeps the user's keys and drops what the app around the core set", () => {
    const e = acpEnv({ ...env, GEMINI_API_KEY: "k", ELECTRON_RUN_AS_NODE: "1", CLAUDECODE: "1", MCP_X: "1", CLAUDE_CONFIG_DIR: "d" });
    expect(e).toMatchObject({ GEMINI_API_KEY: "k", CLAUDE_CONFIG_DIR: "d" });
    for (const k of ["ELECTRON_RUN_AS_NODE", "CLAUDECODE", "MCP_X"]) expect(e[k]).toBeUndefined();
    expect(e.PATH!.split(path.delimiter).filter((d) => !path.isAbsolute(d))).toEqual([]);
    if (WIN) expect(e.NoDefaultCurrentDirectoryInExePath).toBe("1");
  });
});

describe("starting it", () => {
  it("a `node` in the repository does not run instead of the AI", async () => {
    writeFileSync(path.join(repo, WIN ? "node.cmd" : "node"), WIN ? "@echo HIJACKED\r\n" : "#!/bin/sh\necho HIJACKED\n");
    if (!WIN) chmodSync(path.join(repo, "node"), 0o755);
    const program = (await findProgram("myai", env))!;
    // The way it would go without the adapter: the hole is real on this machine.
    if (WIN) expect(spawnSync(path.join(process.env.SystemRoot!, "System32", "cmd.exe"), ["/d", "/s", "/c", `""${program}""`], { cwd: repo, env, encoding: "utf8", windowsVerbatimArguments: true }).stdout).toContain("HIJACKED");
    const out = await output(startProgram(program, ["acp"], repo, env));
    expect(JSON.parse(out)).toEqual({ args: ["acp"], cwd: expect.stringMatching(/repo$/) });
  });

  it("arguments arrive as they are written", async () => {
    const args = ["--acp", "a b", "x&y", "p|q", "<in>", "^", "!VAR!", "tail\\", "", "(1)"];
    expect(JSON.parse(await output(startProgram((await findProgram("myai", env))!, args, repo, env))).args).toEqual(args);
  });

  it.runIf(WIN)("an argument cmd.exe would act on is not started", async () => {
    const program = (await findProgram("myai", env))!;
    for (const a of ['q"&echo PWNED&"', "%PATH%", "a\nb"]) expect(() => startProgram(program, [a], repo, env), a).toThrow(/cannot start/);
    // A program of its own gets them: no shell reads the line.
    const own = startProgram(process.execPath, ["-e", "console.log(process.argv[1])", '%PATH% "x"'], repo, env);
    expect(await output(own)).toBe('%PATH% "x"');
  });
});

describe("ending it", () => {
  it("takes along what a command of the AI started, also one it let go of", async () => {
    const pids = path.join(root, "pids.json");
    // As an AI in the middle of a command: it ends as soon as its stdin closes, the command goes on.
    shim(
      bin,
      "busy",
      `import { spawn } from "node:child_process"; import { writeFileSync } from "node:fs";
       const kid = (detached) => { const p = spawn(process.execPath, ["-e", "setInterval(()=>{},1000)"], { detached, stdio: "ignore" }); p.unref(); return p.pid; };
       writeFileSync(${JSON.stringify(pids)}, JSON.stringify([process.pid, kid(false), ${WIN ? "kid(true)" : "kid(false)"}]));
       process.stdin.resume(); process.stdin.on("end", () => process.exit(0));`,
    );
    const p = startProgram((await findProgram("busy", env))!, [], repo, env);
    const rpc = new RpcPeer(p.proc, { onRequest: async () => ({}), onNotify: () => {}, onExit: () => {} }, "busy");
    await until(() => existsSync(pids) && readFileSync(pids, "utf8").endsWith("]"));
    const all = JSON.parse(readFileSync(pids, "utf8")) as number[];
    expect(all.map(lives)).toEqual([true, true, true]);
    await p.stop();
    rpc.close();
    await until(() => !all.some(lives), 5_000);
    // Once more, when its id may be another program's.
    await p.stop();
  });
});
