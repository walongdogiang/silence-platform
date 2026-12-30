import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { inRoots } from "../chatFolder";
import { overviewReader, SOON_MS } from "../chatOverview";
import { LangContext } from "../i18n";
import { namesOf, showsInApp } from "../outputs";
import { stepsOfTurn } from "../steps";
import type { PrInfo, SessionOverview } from "../types";
import { ChatOverview, hasOverview, type ChatSteps } from "./ChatOverview";

const noop = () => {};
const PR: PrInfo = { url: "https://github.com/acme/app/pull/7", repo: "acme/app", number: 7, title: "A PR", state: "open", draft: false, conflict: false, checks: "pass", additions: 1, deletions: 2, sessions: ["s"], linked_at: 1, checked_at: 1 };
const o = (over: Partial<SessionOverview> = {}): SessionOverview => ({ environment: null, outputs: { files: [] }, connectors: [], ...over });
const env = { folder: "D:\\work\\shop", name: "shop" };
const view = (...paths: string[]) => paths.map((path) => ({ path, view: true as const }));
const worktree = (branch: string) => ({ w: { path: env.folder, branch, base: "main", reason: "write" as const }, unmerged: [], onMerge: noop, onFix: noop, onKeep: noop, sharedWith: async () => [], onDiscard: noop, onClose: noop });
const render = (overview?: SessionOverview, prs: PrInfo[] = [], more: { steps?: ChatSteps; branch?: string } = {}) =>
  renderToStaticMarkup(
    <LangContext.Provider value="en">
      <ChatOverview overview={overview} steps={more.steps} changes={{ prs, ago: () => "2m", onOpen: noop, ...(more.branch ? { worktree: worktree(more.branch) } : {}) }} onOpenOutput={noop} onStopTask={async () => true} />
    </LangContext.Provider>,
  );
const parts = (html: string) => [...html.matchAll(/<section[^>]*aria-label="([^"]+)"/g)].map((m) => m[1]);

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("ChatOverview (T-351.2)", () => {
  it("nothing to show: no block at all; a part without anything is not there", () => {
    expect(render()).toBe("");
    expect(render(o())).toBe("");
    expect(parts(render(o({ environment: env })))).toEqual(["Environment"]);
    expect(parts(render(undefined, [PR]))).toEqual(["Changes"]);
    // A chat in its own worktree has Changes before it has a PR (T-372.6).
    expect(hasOverview(undefined, { prs: [], worktree: {} })).toBe(true);
    expect(hasOverview(undefined, { prs: [] })).toBe(false);
    expect(parts(render(o({ environment: env, outputs: { files: view("a.md") }, connectors: [{ name: "docs", status: "connected" }] }), [PR]))).toEqual(["Changes", "Outputs", "Environment", "Connectors"]);
  });

  it("Steps (T-388): the one the AI is on, only that one, with its time and the count", () => {
    const line = { kind: "steps" as const, steps: ["Read the code", "Write <b>it</b>", "Test it"], current: 1, work: [{ ms: 60_000 }, { ms: 5000 }, null] };
    const html = render(undefined, [PR], { steps: { line, phase: "working" } });
    expect(parts(html)).toEqual(["Steps", "Changes"]);
    for (const x of ["2/3 · 1m", "Write &lt;b&gt;it&lt;/b&gt;", ">5s<", "steps-ring", 'aria-label="In progress"']) expect(html).toContain(x);
    for (const x of ["Read the code", "Test it"]) expect(html).not.toContain(x);
    expect(render(undefined, [], { steps: { line, phase: "awaiting_permission" } })).not.toContain("steps-ring");
    // Every step told as done while the turn goes on.
    const over = render(undefined, [], { steps: { line: { ...line, current: 3 }, phase: "working" } });
    for (const x of ["3/3", "Test it", 'aria-label="Done"']) expect(over).toContain(x);

    // The list of an earlier turn is not of this one.
    expect(stepsOfTurn([{ kind: "user", text: "a" }, line])).toBe(line);
    expect(stepsOfTurn([{ kind: "user", text: "a" }, line, { kind: "user", text: "b" }])).toBeUndefined();
  });

  it("Environment: one line with the folder, the branch and the worktree label, each only when there is one", () => {
    const at = (over: object, branch?: string) => render(o({ environment: { ...env, ...over } }), [], { branch });
    expect(at({})).toContain('title="D:\\work\\shop"');
    expect(at({})).toMatch(/>shop</);
    expect(at({})).not.toContain("Worktree");
    expect(at({ branch: "main" })).toMatch(/>shop · main</);
    expect(at({ branch: "silence/x", worktree: true })).toMatch(/>shop · silence\/x<.*>Worktree</);
    expect(at({ commit: "a1b2c3d", worktree: true })).toMatch(/>shop · No branch, at a1b2c3d<.*>Worktree</);
    // Changes names the branch already; another one than its own is still told.
    expect(at({ branch: "silence/x", worktree: true }, "silence/x")).toMatch(/>shop<.*>Worktree</);
    expect(at({ branch: "other", worktree: true }, "silence/x")).toMatch(/>shop · other</);
    // Folded, Changes does not name it.
    vi.stubGlobal("localStorage", { getItem: () => "0", setItem: noop });
    expect(at({ branch: "silence/x", worktree: true }, "silence/x")).toMatch(/>shop · silence\/x</);
  });

  it("Connectors: one line for those that work, one each for those that do not", () => {
    const list: SessionOverview["connectors"] = [{ name: "docs", status: "connected" }, { name: "<b>mail</b>", status: "needs_auth" }, { name: "db", status: "failed" }, { name: "slow", status: "connecting" }];
    const folded = render(o({ connectors: list }));
    for (const x of ["2 more connectors", "&lt;b&gt;mail&lt;/b&gt;", "Needs sign-in", ">db<", "Failed"]) expect(folded).toContain(x);
    for (const x of ["docs", "slow"]) expect(folded).not.toContain(x);
    expect(render(o({ connectors: [list[0]!] }))).toContain(">1 connector<");
    expect(render(o({ connectors: [list[0]!, list[3]!] }))).toContain(">2 connectors<");
    expect(render(o({ connectors: [list[2]!] }))).not.toContain("<button");

    vi.stubGlobal("localStorage", { getItem: (k: string) => (k === "silence.shell.connectorsOpen" ? "1" : null), setItem: noop });
    const open = render(o({ connectors: [...list!, { name: "own", status: "connected", shared: true }] }));
    for (const x of ["docs", "Connected", "Connecting…", "Shared by 5ilence"]) expect(open).toContain(x);
    expect(open.match(/>db</g)).toHaveLength(1);
  });

  it("Outputs: three files to look at, how many more, and every other file behind one line", () => {
    const html = render(o({ outputs: { files: [...view("docs/plan.md", "a.png", "b.csv", "c.html", "d.pdf"), { path: "src/x.ts" }, { path: "src/y.ts" }] } }));
    expect(html).toMatch(/plan\.md<\/span><span class="overview-dim">docs</);
    expect(html).toContain("Show 2 more");
    expect(html).toContain("+ 2 other files");
    expect(html).not.toContain("x.ts");
    expect(render(o({ outputs: { files: [{ path: "x.ts" }] } }))).toContain("+ 1 other file<");
    expect(render(o({ outputs: { files: [{ path: "x.ts" }, { path: "y.ts" }], cut: true } }))).toContain("+ over 2 other files");
    expect(html.match(/Show in folder/g)).toBeNull(); // the first three are shown in the app
  });

  it("Background tasks (T-351.3): each that runs, with its time and Stop, then how many failed", () => {
    const none = { running: [], finished: 0, failed: 0, stopped: 0 };
    expect(render(o({ background: none }))).toBe("");
    const running = [{ id: "a", kind: "command" as const, title: "Dev <b>server</b>", command: "npm run dev", since: Date.now() - 72_500 }, { id: "b", kind: "agent" as const, title: "Look around", since: Date.now() }];
    const html = render(o({ background: { ...none, running, finished: 27, failed: 4 } }));
    expect(parts(html)).toEqual(["Background tasks"]);
    for (const s of ["Dev &lt;b&gt;server&lt;/b&gt;", "npm run dev", "1m 12s", 'aria-label="Stop Look around"', "4 failed"]) expect(html).toContain(s);
    expect(html.match(/class="overview-stop"/g)).toHaveLength(2);
    // What is over and needs nobody takes no line (T-388).
    expect(html).not.toContain("finished");
    expect(render(o({ background: { ...none, finished: 27, stopped: 1 } }))).toBe("");
    // A clock that was set back: not a negative time.
    expect(render(o({ background: { ...none, running: [{ ...running[1]!, since: Date.now() + 60_000 }] } }))).toContain(">0s<");

    vi.stubGlobal("localStorage", { getItem: () => "0", setItem: noop });
    expect(render(o({ background: { ...none, running, finished: 27 } }))).toContain("2 running");
    expect(render(o({ background: { ...none, finished: 27, failed: 1 } }))).toContain("1 failed");
  });

  it("folded parts say the least there is to know", () => {
    vi.stubGlobal("localStorage", { getItem: () => "0", setItem: noop });
    const html = render(o({ environment: { ...env, branch: "main" }, outputs: { files: view("a.md", "b.md") } }), [PR]);
    expect(html).not.toContain("<li");
    for (const s of [">shop · main<", "2 files", "#7"]) expect(html).toContain(s);
  });
});

describe("opening a file of Outputs", () => {
  it("names, and what the app can show itself", () => {
    expect(namesOf("docs/a/plan.md")).toEqual({ name: "plan.md", dir: "docs/a" });
    expect(namesOf("D:\\out\\plan.md")).toEqual({ name: "plan.md", dir: "D:\\out" });
    expect(namesOf("plan.md")).toEqual({ name: "plan.md", dir: "" });
    for (const p of ["a.md", "a.csv", "a.PNG", "a.ts", "Makefile"]) expect(showsInApp(p), p).toBe(true);
    for (const p of ["a.pdf", "a.xlsx", "page.HTML", "a.mp4", "a.zip"]) expect(showsInApp(p), p).toBe(false);
  });

  it("a file outside every folder the app may read is not tried", () => {
    expect(inRoots("a.md", ["D:/w"])).toBe(true);
    expect(inRoots("D:\\w\\a.md", [undefined, "D:/w/"])).toBe(true);
    expect(inRoots("D:/www/a.md", ["D:/w"])).toBe(false);
  });
});

describe("overviewReader", () => {
  it("asked while it reads, it reads once more: the end of a turn is never missed", async () => {
    const answers: Array<(o: SessionOverview) => void> = [];
    const got: number[] = [];
    const r = overviewReader(() => new Promise((res) => answers.push(res)), (_id, x) => got.push(x.outputs.files.length));
    const first = r.read("s");
    void r.read("s");
    void r.read("s");
    expect(answers).toHaveLength(1);
    answers[0]!(o());
    await vi.waitFor(() => expect(answers).toHaveLength(2));
    answers[1]!(o({ outputs: { files: view("a.md") } }));
    await first;
    expect(got).toEqual([0, 1]);
  });

  it("many tools of a turn: one read, and none once the chat is left; a failed read keeps what is shown", async () => {
    vi.useFakeTimers();
    const rpc = vi.fn(async () => Promise.reject<SessionOverview>(new Error("off")));
    const onRead = vi.fn();
    const r = overviewReader(rpc, onRead);
    for (let i = 0; i < 5; i++) r.soon("s");
    expect(rpc).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(SOON_MS);
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(onRead).not.toHaveBeenCalled();
    r.soon("s");
    r.stop();
    await vi.advanceTimersByTimeAsync(SOON_MS);
    expect(rpc).toHaveBeenCalledTimes(1);
  });
});
