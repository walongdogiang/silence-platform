// A result on its way to GitHub (T-280.6). `origin` is a bare repository on this PC, `gh` a script; nothing leaves it.
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { phoneOut } from "../sessions/turnLine.js";
import { fakeGitHub, git, refusal, repoWith, stateOf, world } from "./jobs.testkit.js";
import { clean, githubRepo } from "./publish.js";
import type { FileChange } from "./repo.js";
import type { Jobs, JobsOptions } from "./runner.js";
import { JobStore } from "./store.js";
import type { JobRecord } from "./types.js";

vi.setConfig({ testTimeout: 150_000 });

const ID = "20261224-2000-ab12";
const BRANCH = `job/${ID}`;
const HEAD = `refs/heads/${BRANCH}`;
// Put together here, so that no scanner takes this file for one that leaks.
const KEY = `ghp_${"aB3dE5gH7jK9mN1p".repeat(3)}`;
/** A test file with a fake key, as projects have them. */
const old = `const token = "${KEY}";\n`;
const put = (root: string, files: Record<string, string | Buffer>) => {
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    writeFileSync(path.join(root, name), text);
  }
  if (Object.keys(files).length) git(root, "add", "-f", "--", ...Object.keys(files));
};
const commit = (root: string, files: Record<string, string | Buffer>, message: string) => (put(root, files), git(root, "commit", "-q", "-m", message), git(root, "rev-parse", "HEAD"));

/** A project on "GitHub" with a finished job whose result changes `files`. `before`: what the user does after the first push. */
function shop(files: Record<string, string | Buffer>, o: { project?: Record<string, string>; before?: (root: string) => void; job?: Partial<JobRecord>; message?: string } = {}) {
  const w = world({ files: { "package.json": '{"scripts":{"test":"x"}}', ...o.project } });
  const hub = fakeGitHub(w.root);
  o.before?.(w.root);
  const base = git(w.root, "rev-parse", "HEAD");
  const branch = git(w.root, "branch", "--show-current");
  git(w.root, "switch", "-q", "--detach");
  const result = commit(w.root, files, o.message ?? "Add CSV export\n\nWith a header line.");
  git(w.root, "update-ref", `refs/silence/jobs/${ID}`, result);
  git(w.root, "switch", "-q", branch);
  const rec: JobRecord = {
    v: 1, id: ID, cli: "claude", root: w.root, project: "shop", title: "Add CSV export", goal: "Add a CSV export.\nWith a header line.", criteria: [{ text: "pnpm test passes", met: true, note: "@everyone I ran it" }],
    state: "done", step: "cleaning", created_at: "2026-12-24T20:00:00.000Z", ended_at: "2026-12-24T21:00:00.000Z", base, summary: "Closes #1", refused: 0, usage: { input: 0, output: 0, usd: 0 },
    checks: { state: "passed", changed: [], results: [{ command: "pnpm test", ok: true, exit_code: 0, ms: 1, output: "" }] },
    result: { ref: `refs/silence/jobs/${ID}`, commit: result, finished: true, ignored: [], files: git(w.root, "diff-tree", "-r", "--no-renames", "--name-status", "-z", base, result).split("\0").reduce<FileChange[]>((all, x, i, parts) => (i % 2 ? [...all, { path: x, change: parts[i - 1] === "A" ? "added" : "modified", added: 1, removed: 0 }] : all), []) },
    ...o.job,
  };
  new JobStore(w.f.dataDir).save(rec);
  const core = (over: Partial<JobsOptions> = {}): Jobs => w.make([], { github: hub.options, ...over }).jobs;
  return { w, hub, root: w.root, base, result, core, jobs: core(), onDisk: () => JSON.parse(readFileSync(path.join(w.f.dataDir, "jobs", ID, "job.json"), "utf8")) as JobRecord };
}
/** What the check says is in the way, and that nothing was pushed. */
async function stopped(s: ReturnType<typeof shop>, jobs = s.jobs) {
  const plan = await jobs.pushCheck(ID);
  expect(plan.ready).toBe(false);
  expect(plan.token).toBeUndefined();
  await expect(jobs.push(ID, "x")).rejects.toThrow(plan.problem!.message);
  expect(Object.keys(s.hub.heads())).not.toContain(HEAD);
  expect(s.hub.state().pulls).toEqual([]);
  return plan;
}

describe.concurrent("a result on GitHub", () => {
  it("is a new branch and a draft pull request, and only after the yes", async () => {
    const s = shop({ "src/export.ts": "export const a = 1;\n" });
    const ran = path.join(s.root, "..", `ran-${path.basename(s.root)}`);
    const hooks = path.join(s.root, ".hooks");
    mkdirSync(hooks);
    writeFileSync(path.join(hooks, "pre-push"), `#!/bin/sh\necho ran > "${ran.replaceAll("\\", "/")}"\nexit 1\n`);
    git(s.root, "config", "core.hooksPath", hooks);
    git(s.root, "config", "push.followTags", "true");
    git(s.root, "tag", "-a", "v1", "-m", "mine", s.base);
    const before = stateOf(s.root);
    const main = s.hub.heads();

    const plan = await s.jobs.pushCheck(ID);
    expect(plan).toMatchObject({ ready: true, repo: "acme/shop", public: false, branch: BRANCH, base: "main", unpushed: [], runs: [], secrets: [], title: "Add CSV export" });
    expect(plan.problem).toBeUndefined();
    expect(s.hub.heads(), "looking pushes nothing").toEqual(main);
    expect(s.hub.state().calls.every((c) => c.method === "GET")).toBe(true);
    expect(s.jobs.list()[0]!.result).not.toHaveProperty("push");
    await expect(s.jobs.push(ID, "another")).rejects.toThrow("something changed");
    const { repo } = s.hub.state();
    s.hub.set({ repo: { ...repo, private: false } });
    await expect(s.jobs.push(ID, plan.token!), "it was private when the user looked").rejects.toThrow("something changed");
    s.hub.set({ repo });
    expect(s.hub.heads()).toEqual(main);

    const push = await s.jobs.push(ID, plan.token!);
    expect(push).toEqual({ repo: "acme/shop", branch: BRANCH, base: "main", pushed: true, pr: { url: "https://github.com/acme/shop/pull/7", number: 7 } });
    expect(s.hub.heads(), "one commit on one new branch, no tag").toEqual({ ...main, [HEAD]: s.result });
    const { pulls, calls } = s.hub.state();
    expect(pulls).toMatchObject([{ draft: true, title: "Add CSV export", base: { ref: "main" }, head: { ref: BRANCH } }]);
    expect(pulls[0]!.body).toContain("Add a CSV export.\nWith a header line.");
    expect(pulls[0]!.body).toContain("- [x] pnpm test passes");
    expect(pulls[0]!.body).toContain("- passed: `pnpm test`");
    expect(pulls[0]!.body, "no words of the AI").not.toMatch(/everyone|Closes/);
    expect(calls.every((c) => path.resolve(c.cwd) === path.resolve(s.w.f.dataDir)), "gh never starts in a repository").toBe(true);
    expect(stateOf(s.root), "but for the note where the branch is").toMatchObject({ head: before.head, index: before.index, config: before.config, status: before.status });
    expect(() => readFileSync(ran), "no hook").toThrow();

    // Said once more, or after a restart: the same one.
    expect(await s.jobs.push(ID, "whatever")).toEqual(push);
    expect(s.onDisk().result!.push).toEqual(push);
    expect(await s.core().push(ID, "whatever")).toEqual(push);
    expect(s.hub.state().pulls.length).toBe(1);
    await s.jobs.get(ID); // waits for what is being written
    const audit = readFileSync(path.join(s.w.f.dataDir, "audit.jsonl"), "utf8").split("\n").filter((l) => l.includes("job.push")).map((l) => (JSON.parse(l) as { detail: { step: string } }).detail.step);
    expect(audit).toEqual(["failed", "failed", "start", "pushed", "pull_request"]);
  });

  it("takes the user's own commits along only when they were shown", async () => {
    const s = shop({ "a.txt": "two\n" }, { before: (root) => (commit(root, { "b.txt": "1\n" }, "Mine: first\n\nMore."), commit(root, { "b.txt": "2\n" }, "Mine: second")) });
    const plan = await s.jobs.pushCheck(ID);
    expect(plan.unpushed.map((c) => c.title)).toEqual(["Mine: second", "Mine: first"]);
    expect(plan.unpushed[0]).toMatchObject({ commit: s.base, date: expect.stringMatching(/^\d{4}-/) as string });
    await s.jobs.push(ID, plan.token!);
    expect(git(s.hub.bare, "rev-list", "--count", BRANCH, "^main")).toBe("3");
  });

  it("says when the pull request will show more than what is pushed", async () => {
    const s = shop({ "a.txt": "two\n" }, { before: (root) => (git(root, "switch", "-q", "-c", "side"), commit(root, { "b.txt": "1\n" }, "One"), commit(root, { "b.txt": "2\n" }, "Two"), git(root, "push", "-q", "origin", "side")) });
    const plan = await s.jobs.pushCheck(ID);
    expect(plan).toMatchObject({ ready: true, unpushed: [], more: 2 });
    git(s.hub.bare, "update-ref", "-d", "refs/heads/side"); // the project still has `origin/side`
    expect(await s.jobs.pushCheck(ID)).toMatchObject({ unpushed: [{ title: "Two" }, { title: "One" }], more: 0 });
    await expect(s.jobs.push(ID, plan.token!), "not what was shown").rejects.toThrow("something changed");
    expect(Object.keys(s.hub.heads())).toEqual(["refs/heads/main"]);
  });

  describe.concurrent("knows what is there from GitHub, not from what git noted here", () => {
    const other = (s: ReturnType<typeof shop>, message: string) => {
      const dir = path.join(s.w.f.base, "other");
      git(s.w.f.base, "clone", "-q", s.hub.bare, dir);
      git(dir, "config", "user.name", "x");
      git(dir, "config", "user.email", "x@example.com");
      commit(dir, { "c.txt": "c\n" }, message);
      git(dir, "push", "-q", "origin", "main");
    };

    it("GitHub is ahead of the project", async () => {
      const s = shop({ "a.txt": "two\n" });
      other(s, "Theirs");
      const plan = await s.jobs.pushCheck(ID);
      expect(plan).toMatchObject({ ready: true, unpushed: [], more: 0 });
      s.hub.set({ fail: { "GET compare": "HTTP 502" } });
      expect((await s.jobs.pushCheck(ID)).unpushed, "no word of GitHub: not there").toMatchObject([{ title: "first" }]);
      s.hub.set({ fail: {} });
      await s.jobs.push(ID, plan.token!);
      expect(s.hub.heads()[HEAD]).toBe(s.result);
    });

    it("both went on", async () => {
      const s = shop({ "a.txt": "two\n" }, { before: (root) => void commit(root, { "b.txt": "1\n" }, "Mine") });
      other(s, "Theirs");
      expect(await s.jobs.pushCheck(ID)).toMatchObject({ ready: true, unpushed: [{ title: "Mine" }], more: 0 });
    });

    it("a commit was taken back there", async () => {
      let bad = "";
      const s = shop({ "a.txt": "two\n" }, { before: (root) => ((bad = commit(root, { "conf.txt": `token=${KEY}\n` }, "Oops")), git(root, "push", "-q", "origin", "main")) });
      expect((await s.jobs.pushCheck(ID)).ready).toBe(true);
      git(s.hub.bare, "update-ref", "refs/heads/main", `${bad}~1`);
      expect(git(s.root, "rev-parse", "origin/main"), "nobody fetched").toBe(bad);
      const plan = await stopped(s);
      expect(plan.secrets).toMatchObject([{ file: "conf.txt", commit: bad }]);
    });

    it("origin leads to another repository now", async () => {
      const s = shop({ "a.txt": "two\n" }, { before: (root) => (commit(root, { "private.txt": "p\n" }, "Private"), git(root, "push", "-q", "origin", "main")) });
      const two = fakeGitHub(repoWith({ "readme.md": "public\n" }));
      git(s.root, "remote", "set-url", "origin", two.bare);
      const jobs = s.core({ github: two.options });
      const plan = await jobs.pushCheck(ID);
      expect(plan.unpushed.map((c) => c.title)).toEqual(["Private", "first"]);
      expect(Object.keys(two.heads())).toEqual(["refs/heads/main"]);
    });
  });
});

describe.concurrent("secrets", () => {
  it("stop the push: where they are is said, what they are is not", async () => {
    const s = shop({ "src/a.ts": `one\nconst token = "${KEY}";\n`, "conf/.env": "PIN=1\n", ".env.example": "TOKEN=\n", "note.txt": Buffer.from(`\ufeffkey\r\n${KEY}\r\n`, "utf16le") });
    const plan = await stopped(s);
    expect(plan.problem!.code).toBe("secrets");
    expect(plan.secrets).toEqual([
      { file: "conf/.env", commit: s.result, kind: "file that holds secrets" },
      { file: "note.txt", line: 2, commit: s.result, kind: "GitHub token" },
      { file: "src/a.ts", line: 2, commit: s.result, kind: "GitHub token" },
    ]);
    const everything = JSON.stringify([plan, await s.jobs.get(ID)]) + readFileSync(path.join(s.w.f.dataDir, "audit.jsonl"), "utf8") + readFileSync(path.join(s.w.f.dataDir, "jobs", ID, "events.jsonl"), "utf8");
    expect(everything).not.toContain(KEY.slice(4, 20));
  });

  it("are looked for in every commit that goes along, also one a later commit took back", async () => {
    let bad = "";
    const s = shop({ "a.txt": "two\n" }, { before: (root) => ((bad = commit(root, { "deploy.sh": `X=1\nAPI_TOKEN=${KEY}\n` }, "Oops")), commit(root, { "deploy.sh": "X=1\n" }, "Take it back")) });
    expect((await stopped(s)).secrets).toEqual([{ file: "deploy.sh", line: 2, commit: bad, kind: "GitHub token" }]);
  });

  it("are looked for in what only a merge wrote, and not in what it brought from GitHub", async () => {
    const merge = (extra: string) => (root: string) => {
      commit(root, { "b.txt": `${KEY}x\n` }, "On GitHub");
      git(root, "push", "-q", "origin", "main");
      git(root, "switch", "-q", "-c", "side", "HEAD~1");
      commit(root, { "c.txt": "c\n" }, "Side");
      git(root, "merge", "-q", "--no-commit", "--no-ff", "main");
      put(root, { "d.txt": extra });
      git(root, "commit", "-q", "-m", "Merge");
    };
    const fine = shop({ "a.txt": "two\n" }, { before: merge("d\n") });
    expect(await fine.jobs.pushCheck(ID)).toMatchObject({ ready: true, secrets: [], unpushed: [{ title: "Merge" }, { title: "Side" }] });
    const evil = shop({ "a.txt": "two\n" }, { before: merge(`${KEY}\n`) });
    expect((await stopped(evil)).secrets).toEqual([{ file: "d.txt", line: 1, commit: evil.base, kind: "GitHub token" }]);
  });

  it("that the file had on GitHub before are no news; another one is", async () => {
    const s = shop({ "test/fake.ts": `${old}export {};\n` }, { project: { "test/fake.ts": old } });
    expect(await s.jobs.pushCheck(ID)).toMatchObject({ ready: true, secrets: [] });
    const other = shop({ "test/fake.ts": old.replace("aB3", "xY9") }, { project: { "test/fake.ts": old } });
    expect((await stopped(other)).secrets).toMatchObject([{ file: "test/fake.ts", line: 1 }]);
  });

  it("are found after hundreds of old ones", async () => {
    const many = Array.from({ length: 300 }, (_, n) => `ghp_${String(n).padStart(36, "a")}`).join("\n");
    const last = shop({ "tape.txt": `${many}\n${KEY}\n` }, { project: { "tape.txt": many } });
    expect((await stopped(last)).secrets).toMatchObject([{ file: "tape.txt", line: 301 }]);
  });

  it("that only moved to another file are no news", async () => {
    const move = (extra: Record<string, string>) => (root: string) => (git(root, "mv", "fake.ts", "moved.ts"), put(root, extra), void git(root, "commit", "-q", "-m", "Move"));
    expect(await shop({ "a.txt": "two\n" }, { project: { "fake.ts": old }, before: move({}) }).jobs.pushCheck(ID)).toMatchObject({ ready: true, unpushed: [{ title: "Move" }], secrets: [] });
    const more = shop({ "a.txt": "two\n" }, { project: { "fake.ts": old }, before: move({ "b.ts": old.replace("aB3", "xY9") }) });
    expect((await stopped(more)).secrets).toMatchObject([{ file: "b.ts", line: 1 }]);
  });

  it("are found in a new private key in the place of an old one: OpenSSH keys all begin with the same line", async () => {
    const ssh = (rest: string) => `-----BEGIN OPENSSH ${"PRIVATE KEY"}-----\nb3BlbnNzaC1rZXktdjEAAAAABG5vbmUAAAAEbm9uZQAAAAAAAAABAAAAMwAAAAtzc2gtZW\n${rest.repeat(8)}\n-----END`;
    const key = shop({ "test/key": ssh("aB3dE5gH") }, { project: { "test/key": ssh("xY9zE5gH") } });
    expect((await stopped(key)).secrets).toMatchObject([{ file: "test/key", line: 1, kind: "private key" }]);
  });

  it("by the name of a file: also when it is replaced, not when it is only moved", async () => {
    const s = shop({ "certs/server.p12": Buffer.from([0, 1, 2]) }, { project: { "certs/server.p12": "dummy" } });
    expect((await stopped(s)).secrets).toEqual([{ file: "certs/server.p12", commit: s.result, kind: "file that holds secrets" }]);
    const moved = shop({ "a.txt": "two\n" }, { project: { "certs/test.key": "dummy" }, before: (root) => (git(root, "mv", "certs", "fixtures"), void git(root, "commit", "-q", "-m", "Move")) });
    expect(await moved.jobs.pushCheck(ID)).toMatchObject({ ready: true, secrets: [] });
  });

  it("nobody could see in an earlier commit are found where they can be seen", async () => {
    const value = KEY.slice(4, 24);
    const s = shop({ "a.ts": `const password = "${value}";\n` }, { before: (root) => void commit(root, { "a.ts": `connect("app", "${value}");\n` }, "Mine") });
    expect((await stopped(s)).secrets).toMatchObject([{ file: "a.ts", line: 1 }]);
  });

  it("are looked for in files whose names look the same", async () => {
    const s = shop(
      { "a.txt": "two\n" },
      {
        before: (root) => {
          const blob = (text: string) => execFileSync("git", ["hash-object", "-w", "--stdin"], { cwd: root, input: text }).toString().trim();
          const entries = [[KEY, 0xe8], ["fine", 0xe9]].map(([text, last]) => Buffer.concat([Buffer.from(`100644 ${blob(text as string)}\tcaf`), Buffer.from([last as number]), Buffer.from(".txt\0")]));
          execFileSync("git", ["update-index", "-z", "--index-info"], { cwd: root, input: Buffer.concat(entries) });
          git(root, "commit", "-q", "-m", "Old names");
          git(root, "config", "core.protectNTFS", "false");
        },
      },
    );
    expect((await stopped(s)).secrets).toMatchObject([{ file: "caf\ufffd.txt", kind: "GitHub token" }]);
  });

  it("are looked for in what goes out, not in what stands in for it here", async () => {
    const s = shop({ "a.txt": `${KEY}\n` });
    writeFileSync(path.join(s.root, "clean"), "clean\n");
    git(s.root, "replace", git(s.root, "rev-parse", `${s.result}:a.txt`), git(s.root, "hash-object", "-w", "clean"));
    expect((await stopped(s)).secrets.length).toBe(1);
  });

  it("are looked for in the words of the job, which become the commit and the pull request", async () => {
    // Made before 5ilence masked the message: the short one only the mask of the logs knows.
    for (const word of ["hunter2".repeat(2), "hunter22"]) {
      const s = shop({ "a.txt": "two\n" }, { message: `Add CSV export\n\nLog in with password=${word}` });
      expect((await stopped(s)).secrets, word).toEqual([{ commit: s.result, kind: "password or key" }]);
    }
    const masked = shop({ "a.txt": "two\n" }, { job: { criteria: [{ text: `works with ${KEY}`, met: true }] } });
    expect((await masked.jobs.pushCheck(ID)).body).toContain("works with [REDACTED]");
    const other = shop({ "a.txt": "two\n" }, { job: { criteria: [{ text: `works with AGE-SECRET-KEY-1${"QPZRY9X8".repeat(8)}`, met: true }] } });
    expect((await stopped(other)).secrets).toEqual([{ kind: "private key" }]);
  });

  it("in more than can be looked through: nothing goes out", async () => {
    const s = shop({ "a.txt": "x\n".repeat(5000) });
    for (const limits of [{ bytes: 5000 }, { ms: -1 }]) expect((await stopped(s, s.core({ github: { ...s.hub.options, limits } }))).problem!.code).toBe("too_large");
  });
});

describe.concurrent("files that run by themselves", () => {
  it("are named", async () => {
    const all = [".github/workflows/ci.yml", ".githooks/pre-commit", "Scripts/x.txt", ".claude/settings.json", ".codex/config.toml", ".agents/a.md", ".vscode/tasks.json", ".silence/verify.yaml", ".mcp.json", "claude.md", "AGENTS.md", "pnpm-workspace.yaml", ".npmrc", "sub/.gitattributes"];
    const s = shop({ ...Object.fromEntries(all.map((f) => [f, "x\n"])), "src/a.ts": "a\n" });
    const plan = await s.jobs.pushCheck(ID);
    expect(plan.ready, "a warning, not a refusal").toBe(true);
    expect(plan.runs).toEqual([...all].sort());
  });

  it("count a package.json only when what it runs changed", async () => {
    const runs = async (text: string) => (await shop({ "package.json": text, "apps/x/package.json": '{"name":"x"}' }).jobs.pushCheck(ID)).runs;
    expect(await runs('{"scripts":{"test":"x"},"dependencies":{"a":"1"}}')).toEqual([]);
    expect(await runs('{"scripts":{"test":"y"}}')).toEqual(["package.json"]);
    expect(await runs('{"scripts":{"test":"x"},"pnpm":{"onlyBuiltDependencies":["a"]}}')).toEqual(["package.json"]);
    expect(await runs('{"scripts":'), "not to be read").toEqual(["package.json"]);
  });
});

describe.concurrent("what is in the way", () => {
  const files = { "a.txt": "two\n" };
  const problem = async (s: ReturnType<typeof shop>, jobs?: Jobs) => (await stopped(s, jobs)).problem!.code;

  it("origin", async () => {
    const s = shop(files);
    expect(await problem(s, s.core({ github: { ...s.hub.options, repoOf: githubRepo } }))).toBe("not_github");
    git(s.root, "config", "--add", "remote.origin.pushurl", s.hub.bare);
    git(s.root, "config", "--add", "remote.origin.pushurl", path.join(s.w.f.base, "elsewhere.git"));
    expect(await problem(s)).toBe("not_github");
    git(s.root, "remote", "remove", "origin");
    expect(await problem(s)).toBe("no_origin");
  });

  it("gh, and it goes on once that is solved", async () => {
    const s = shop(files);
    expect(await problem(s, s.core({ github: { ...s.hub.options, gh: ["gh-that-is-not-there"] } }))).toBe("gh_missing");
    s.hub.set({ signedOut: true });
    expect(await problem(s)).toBe("gh_signed_out");
    s.hub.set({ signedOut: false, offline: true });
    expect(await problem(s)).toBe("offline");
    s.hub.set({ offline: false, fail: { "GET repo": "HTTP 500" } });
    expect(await problem(s)).toBe("github_failed");
    s.hub.set({ fail: {} });
    const plan = await s.jobs.pushCheck(ID);
    await s.jobs.push(ID, plan.token!);
    expect(s.hub.heads()[HEAD]).toBe(s.result);
  });

  it("the repository on GitHub", async () => {
    const s = shop(files);
    const { repo } = s.hub.state();
    s.hub.set({ repo: { ...repo, permissions: { push: false } } });
    expect(await problem(s)).toBe("no_access");
    s.hub.set({ repo: { ...repo, archived: true } });
    expect(await problem(s)).toBe("no_access");
    s.hub.set({ repo: { ...repo, default_branch: "trunk" } });
    expect(await problem(s)).toBe("empty_repository");
    s.hub.set({ repo: { ...repo, full_name: "acme/other" } });
    expect(await problem(s)).toBe("no_access");
  });

  it("the branch: never the default one, never one with something else in it", async () => {
    const s = shop(files);
    git(s.hub.bare, "update-ref", HEAD, s.base);
    const { repo } = s.hub.state();
    const plan = await s.jobs.pushCheck(ID);
    expect(plan.problem!.code).toBe("branch_taken");
    await expect(s.jobs.push(ID, "x")).rejects.toThrow("already on GitHub");
    expect(s.hub.heads()[HEAD]).toBe(s.base);
    s.hub.set({ repo: { ...repo, default_branch: BRANCH } });
    git(s.root, "push", "-q", "origin", `${s.result}:${HEAD}`);
    expect((await s.jobs.pushCheck(ID)).problem!.code).toBe("branch_taken");
    git(s.hub.bare, "update-ref", "-d", HEAD);
    s.hub.set({ repo });
    git(s.hub.bare, "update-ref", "refs/heads/job", s.base);
    expect(await problem(s)).toBe("branch_taken");
  });

  it("the branch comes from the job, whatever the record says", async () => {
    const s = shop(files);
    const { result } = s.onDisk();
    new JobStore(s.w.f.dataDir).save({ ...s.onDisk(), result: { ...result!, push: { repo: "acme/shop", branch: "main", base: "main", pushed: true } } });
    const jobs = s.core();
    const plan = await jobs.pushCheck(ID);
    expect(plan).toMatchObject({ ready: true, branch: BRANCH });
    expect(plan.pushed).toBeUndefined();
    await jobs.push(ID, plan.token!);
    expect(s.hub.heads()).toEqual({ "refs/heads/main": s.base, [HEAD]: s.result });
  });

  it("a result that is on GitHub already", async () => {
    const s = shop(files);
    git(s.root, "push", "-q", "origin", `${s.result}:refs/heads/main`);
    expect(await problem(s)).toBe("nothing_new");
  });

  it("a project whose history is not there", async () => {
    const s = shop(files, {
      before: (root) => {
        for (let n = 0, at = git(root, "rev-parse", "HEAD"); n < 200; n++) git(root, "update-ref", "HEAD", (at = git(root, "commit-tree", "HEAD^{tree}", "-p", at, "-m", String(n))));
      },
    });
    expect(await problem(s)).toBe("too_many_commits");
  });

  it("a job that is not over, and one that is on its way", async () => {
    for (const job of [{ state: "needs_you", reason: "question", paused: true, in_sandbox: true }, { state: "failed", in_sandbox: true }] as const) {
      const s = shop(files, { job });
      expect(await refusal(s.jobs.pushCheck(ID))).toEqual(["busy"]);
      expect(await refusal(s.jobs.push(ID, "x"))).toEqual(["busy"]);
    }
    const s = shop(files, { job: { state: "stopped", reason: "user" } });
    const { token } = await s.jobs.pushCheck(ID);
    const first = s.jobs.push(ID, token!);
    expect(await refusal(s.jobs.push(ID, token!))).toEqual(["busy"]);
    expect(await refusal(s.jobs.discard(ID))).toEqual(["busy"]);
    expect((await first).pr!.number).toBe(7);
    expect(s.hub.state().pulls.length).toBe(1);
    const gone = s.jobs.discard(ID);
    expect(await refusal(s.jobs.pushCheck(ID))).toEqual(["busy"]);
    await gone;
    expect(s.hub.heads()[HEAD], "GitHub keeps it").toBe(s.result);
  });
});

describe.concurrent("for the phone (T-280.14)", () => {
  const phone = { phone: true } as const;
  const stillIn = () => undefined;
  const cases: Array<[string, () => ReturnType<typeof shop>]> = [
    ["phone_unpushed", () => shop({ "a.txt": "two\n" }, { before: (root) => void commit(root, { "b.txt": "1\n" }, "Mine") })],
    ["phone_runs", () => shop({ "a.txt": "two\n", ".github/workflows/ci.yml": "on: push\n" })],
    ["phone_runs", () => shop({ "package.json": '{"scripts":{"test":"y"}}' })],
    ["phone_files", () => shop(Object.fromEntries(Array.from({ length: 301 }, (_, i) => [`f/${i}.txt`, "1\n"])))],
  ];
  it.each(cases)("%s: refused, also with the token of Studio's plan", async (code, make) => {
    const s = make();
    const plan = await s.jobs.pushCheck(ID, phone);
    expect(plan).toMatchObject({ ready: false, problem: { code } });
    expect(plan.token).toBeUndefined();
    const { ready, token } = await s.jobs.pushCheck(ID);
    expect(ready, "Studio may").toBe(true);
    await expect(s.jobs.push(ID, token!, stillIn)).rejects.toMatchObject({ code });
    expect(Object.keys(s.hub.heads())).not.toContain(HEAD);
    expect(s.hub.state().pulls).toEqual([]);
    expect(s.onDisk().result!.push_error).toBe(code);
    expect((await s.jobs.push(ID, token!)).pr!.number).toBe(7);
    expect(s.onDisk().result).not.toHaveProperty("push_error");
  });

  it("just 300 files, with commits that are on GitHub in another branch: one branch, one draft pull request", async () => {
    const s = shop(Object.fromEntries(Array.from({ length: 300 }, (_, i) => [`f/${i}.txt`, "1\n"])), { before: (root) => (git(root, "switch", "-q", "-c", "side"), commit(root, { "b.txt": "1\n" }, "One"), git(root, "push", "-q", "origin", "side")) });
    const plan = await s.jobs.pushCheck(ID, phone);
    expect(plan).toMatchObject({ ready: true, more: 1 });
    await s.jobs.push(ID, plan.token!, stillIn);
    expect(Object.keys(s.hub.heads())).toEqual([HEAD, "refs/heads/main", "refs/heads/side"]);
    expect(s.hub.state().pulls).toMatchObject([{ draft: true, title: plan.title, body: plan.body }]);
  });

  it("opens the pull request of a branch that Studio pushed", async () => {
    const s = shop({ "a.txt": "two\n" }, { before: (root) => void commit(root, { "b.txt": "1\n" }, "Mine") });
    s.hub.set({ fail: { "POST pulls": "no" } });
    await expect(s.jobs.push(ID, (await s.jobs.pushCheck(ID)).token!)).rejects.toThrow("no");
    expect(s.onDisk().result).toMatchObject({ push: { pushed: true }, push_error: "github_failed" });
    s.hub.set({ fail: {} });
    const plan = await s.jobs.pushCheck(ID, phone);
    expect(plan).toMatchObject({ ready: true, pushed: true });
    expect((await s.jobs.push(ID, plan.token!, stillIn)).pr!.number).toBe(7);
  });

  it("thrown out before the push begins: why the last try failed is still there", async () => {
    const s = shop({ "a.txt": "two\n" });
    s.hub.set({ fail: { "POST pulls": "no" } });
    await expect(s.jobs.push(ID, (await s.jobs.pushCheck(ID)).token!)).rejects.toThrow("no");
    const before = s.onDisk();
    expect(before.result).toMatchObject({ push: { pushed: true }, push_error: "github_failed" });
    s.hub.set({ fail: {} });
    const { token } = await s.jobs.pushCheck(ID, phone);
    const out = () => {
      throw phoneOut();
    };
    await expect(s.jobs.push(ID, token!, out)).rejects.toMatchObject({ data: { code: "phone_out" } });
    expect(s.onDisk()).toEqual(before);
    expect((await s.jobs.push(ID, token!, stillIn)).pr!.number).toBe(7);
    expect(s.onDisk().result).not.toHaveProperty("push_error");
  });

  it("looks for one job after the other", async () => {
    const s = shop({ "a.txt": "two\n" });
    const rec = s.onDisk();
    new JobStore(s.w.f.dataDir).save({ ...rec, id: "20261224-2000-cd34", title: "Other" });
    const jobs = s.core();
    const order: string[] = [];
    await Promise.all([jobs.pushCheck("20261224-2000-cd34", phone).then(() => order.push("first")), jobs.pushCheck(ID, phone).then(() => order.push("second"))]);
    expect(order).toEqual(["first", "second"]);
    const paths = s.hub.state().calls.map((c) => c.path);
    expect(paths.filter((p) => p === "repos/acme/shop")).toHaveLength(2);
    expect(paths.lastIndexOf("repos/acme/shop"), "the second begins when the first is through").toBe(paths.length / 2);
  });

  it("says that it is on its way, from any client", async () => {
    const s = shop({ "a.txt": "two\n" });
    const { token } = await s.jobs.pushCheck(ID);
    const push = s.jobs.push(ID, token!);
    expect((await s.jobs.get(ID)).pushing).toBe(true);
    await push;
    expect(await s.jobs.get(ID)).not.toHaveProperty("pushing");
  });
});

describe.concurrent("a pull request that was not made", () => {
  it("comes with the next try, on the same branch, also after a restart", async () => {
    const s = shop({ "a.txt": "two\n" }, { before: (root) => void commit(root, { "b.txt": "1\n" }, "Mine") });
    const plan = await s.jobs.pushCheck(ID);
    s.hub.set({ fail: { "POST pulls": "Draft pull requests are not supported in this repository." } });
    await expect(s.jobs.push(ID, plan.token!)).rejects.toThrow("Draft pull requests are not supported");
    expect(s.hub.heads()[HEAD]).toBe(s.result);
    expect(s.onDisk().result!.push).toEqual({ repo: "acme/shop", branch: BRANCH, base: "main", pushed: true });

    const again = s.core();
    s.hub.set({ fail: {} });
    const rest = await again.pushCheck(ID);
    expect(rest).toMatchObject({ ready: true, pushed: true, unpushed: [], branch: BRANCH });
    expect((await again.push(ID, rest.token!)).pr!.number).toBe(7);
    expect(Object.keys(s.hub.heads())).toEqual([HEAD, "refs/heads/main"]);
    expect(s.hub.state().pulls.length).toBe(1);
  });

  it("whose answer was lost is found, not made twice", async () => {
    const s = shop({ "a.txt": "two\n" });
    s.hub.set({ lose: true });
    const push = await s.jobs.push(ID, (await s.jobs.pushCheck(ID)).token!);
    expect(push.pr!.number).toBe(7);
    expect(s.hub.state().pulls.length).toBe(1);
  });

  it("a push that GitHub refuses can be tried again", async () => {
    const s = shop({ "a.txt": "two\n" });
    const hook = path.join(s.hub.bare, "hooks", "pre-receive");
    writeFileSync(hook, "#!/bin/sh\necho 'refusing to allow an OAuth App to create a workflow' >&2\nexit 1\n");
    const plan = await s.jobs.pushCheck(ID);
    await expect(s.jobs.push(ID, plan.token!)).rejects.toThrow("refusing to allow an OAuth App to create a workflow");
    expect(s.onDisk().result!.push).toEqual({ repo: "acme/shop", branch: BRANCH, base: "main" });
    writeFileSync(hook, "#!/bin/sh\nexit 0\n");
    expect((await s.jobs.push(ID, (await s.jobs.pushCheck(ID)).token!)).pr!.number).toBe(7);
  });
});

describe("names", () => {
  it("which remotes are on GitHub", () => {
    for (const url of ["https://github.com/acme/shop", "https://github.com/acme/shop.git", "https://me:pw@github.com/acme/shop.git/", "git@github.com:acme/shop.git", "ssh://git@github.com/acme/shop", "ssh://git@ssh.github.com:443/acme/shop.git"]) expect(githubRepo(url), url).toBe("acme/shop");
    for (const url of ["https://github.com@evil.example/acme/shop", "https://github.com.evil.example/acme/shop", "http://github.com/acme/shop", "https://gitlab.com/acme/shop", "C:/github.com/acme/shop", "https://github.com/acme", "file:///github.com/acme/shop", "git@evil.example:github.com/acme/shop"]) expect(githubRepo(url), url).toBeNull();
  });

  it("no login in what git says", () => {
    expect(clean(`fatal: unable to access 'https://me:${KEY}@github.com/acme/shop/': no ${KEY}`)).toBe("fatal: unable to access 'https://github.com/acme/shop/': no [REDACTED]");
  });
});
