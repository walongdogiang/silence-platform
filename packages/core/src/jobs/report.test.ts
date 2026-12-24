import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { awayVerify, runAwayChecks, VerifyBroken } from "./checks.js";
import { fakeSandbox } from "./jobs.testkit.js";
import { SandboxError } from "./sandbox.js";
import { assignment, backAgain, fixChecks, parseReport } from "./report.js";

const two = ["tests pass", "docs updated"];
const block = (o: unknown) => `\`\`\`json\n${JSON.stringify(o)}\n\`\`\``;

describe("after an outage (T-280.11)", () => {
  it("a command that failed for want of a network is run again before the AI gives up", () => {
    expect(backAgain("outage", "Codex")).toMatch(/Codex could not be reached\..*run it once more/);
    expect(backAgain("quota", "Codex")).not.toContain("network");
    const text = fixChecks([{ command: "pnpm install", ok: false, exit_code: 1, ms: 1, output: "ENOTFOUND" }], 1);
    expect(text.indexOf("run that command once more")).toBeGreaterThan(0);
    expect(text.indexOf("run that command once more")).toBeLessThan(text.indexOf('"stuck"'));
  });
});

describe("reading the AI's report", () => {
  it("takes the last block, wherever it stands", () => {
    const early = block({ state: "continue", criteria: [] });
    const last = block({ state: "done", criteria: [{ n: 1, met: true, note: "ran them" }, { n: 2, met: true }] });
    const r = parseReport(`Plan\n${early}\nDid it.\n${last}\n⏳ Đang dở T-1: 2/3`, two)!;
    expect(r.state).toBe("done");
    expect(r.criteria).toEqual([{ text: "tests pass", met: true, note: "ran them" }, { text: "docs updated", met: true }]);
    expect(r.summary).toContain("Did it.");
    expect(r.summary).toContain("⏳ Đang dở");
    expect(parseReport('Done.\n{"state": "stuck", "question": "Which one?"}', two)).toMatchObject({ state: "stuck", question: "Which one?", summary: "Done." });
  });

  it("counts a criterion the AI left out, or did not clearly meet, as not met", () => {
    const met = (criteria: unknown) => parseReport(block({ state: "done", criteria }), two)!.criteria.map((c) => c.met);
    expect(met([{ n: 1, met: true }])).toEqual([true, false]);
    expect(met([{ n: 1, met: "true" }, { n: 2, met: 1 }])).toEqual([false, false]);
    expect(met([{ n: 7, met: true }, null, "x"])).toEqual([false, false]);
    expect(met(undefined)).toEqual([false, false]);
  });

  it("finds no report where there is none", () => {
    for (const a of ["All done!", "", block({ state: "finished" }), "```json\n{ broken\n```", block([1]), block(null), 'I will write {"state":"done"} later']) expect(parseReport(a, two), a).toBeNull();
  });

  it("says the job is approved and names every criterion", () => {
    const a = assignment({ title: "T", goal: "G", criteria: two, folder: "C:\\x" });
    for (const s of ["The job is approved", "C:\\x", "1. tests pass", "2. docs updated", '"stuck"', "these win"]) expect(a).toContain(s);
  });
});

describe("the project's checks", () => {
  const yaml = (run: string) => `rules:\n  - when: ["src/**"]\n    run: ${JSON.stringify(run)}\n`;
  function setup(user?: string) {
    const f = fakeSandbox();
    const home = path.join(f.base, "home");
    mkdirSync(path.join(home, "projects", "p"), { recursive: true });
    if (user !== undefined) writeFileSync(path.join(home, "projects", "p", "verify.yaml"), user);
    mkdirSync(f.sandbox.repo, { recursive: true });
    return { f, load: (committed: string | null) => awayVerify(home, "p", committed, path.join(f.dataDir, "jobs", "j")) };
  }

  it("come from the user, else from the starting commit, and not from the AI's folder", async () => {
    expect((await setup(yaml("mine")).load(yaml("theirs")))!.rules[0]!.run).toBe("mine");
    const s = setup();
    mkdirSync(path.join(s.f.sandbox.repo, ".silence"));
    writeFileSync(path.join(s.f.sandbox.repo, ".silence", "verify.yaml"), yaml("exit 0"));
    expect((await s.load(yaml("theirs")))!.rules[0]!.run).toBe("theirs");
    expect(await s.load(null)).toBeNull();
  });

  it("refuse a file that cannot be read", async () => {
    await expect(setup("rules: [").load(null)).rejects.toBeInstanceOf(VerifyBroken);
    await expect(setup().load("just words")).rejects.toBeInstanceOf(VerifyBroken);
  });

  // Starts PowerShell three times, which takes 19 to 30 s in all on the CI machine (1.4 s here): over the usual limit on a slow day.
  it("run in the sandbox, stop at the first failing part, and say what they printed", async () => {
    const s = setup();
    const cfg = await s.load(yaml("Write-Output first; cmd /c exit 4; Write-Output never"));
    const seen: string[] = [];
    const [r] = await runAwayChecks(cfg, ["src/a.ts"], s.f.sandbox, { MARK: "1" }, (x) => seen.push(x.command));
    expect(r).toMatchObject({ ok: false, exit_code: 4 });
    expect(r!.output).toContain("first");
    expect(r!.output).not.toContain("never");
    expect(seen).toHaveLength(1);
    expect(s.f.calls().every((c) => c.what === "run" && c.serve && c.cwd === s.f.sandbox.repo && c.env!.MARK === "1")).toBe(true);
    expect(await runAwayChecks(cfg, ["docs/a.md"], s.f.sandbox, {}, () => {})).toEqual([]);
    expect((await runAwayChecks(await s.load(yaml("cmd /c exit 0")), ["src/a.ts"], s.f.sandbox, {}, () => {}))[0]!.ok).toBe(true);
  }, 120_000);

  it("stop the job when the wall is not whole", async () => {
    const s = setup();
    s.f.behave({ run: { code: 23526 } });
    await expect(runAwayChecks(await s.load(yaml("cmd /c exit 0")), ["src/a.ts"], s.f.sandbox, {}, () => {})).rejects.toBeInstanceOf(SandboxError);
  });
});
