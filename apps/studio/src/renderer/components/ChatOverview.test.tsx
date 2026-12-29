import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { inRoots } from "../chatFolder";
import { overviewReader, SOON_MS } from "../chatOverview";
import { LangContext } from "../i18n";
import { namesOf, showsInApp } from "../outputs";
import type { PrInfo, SessionOverview } from "../types";
import { ChatOverview, hasOverview } from "./ChatOverview";

const noop = () => {};
const PR: PrInfo = { url: "https://github.com/acme/app/pull/7", repo: "acme/app", number: 7, title: "A PR", state: "open", draft: false, conflict: false, checks: "pass", additions: 1, deletions: 2, sessions: ["s"], linked_at: 1, checked_at: 1 };
const o = (over: Partial<SessionOverview> = {}): SessionOverview => ({ environment: null, outputs: { files: [] }, connectors: [], ...over });
const env = { folder: "D:\\work\\shop", name: "shop" };
const view = (...paths: string[]) => paths.map((path) => ({ path, view: true as const }));
const render = (overview?: SessionOverview, prs: PrInfo[] = []) =>
  renderToStaticMarkup(
    <LangContext.Provider value="en">
      <ChatOverview overview={overview} changes={{ prs, ago: () => "2m", onOpen: noop }} onOpenOutput={noop} onStopTask={async () => true} />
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

  it("Environment: the folder, the branch and the worktree label, each only when there is one", () => {
    const plain = render(o({ environment: env }));
    expect(plain).toContain('title="D:\\work\\shop"');
    expect(plain).not.toContain("Worktree");
    expect(plain.match(/<li/g)).toHaveLength(1);
    expect(render(o({ environment: { ...env, branch: "main" } }))).toMatch(/>main</);
    expect(render(o({ environment: { ...env, branch: "main" } }))).not.toContain("Worktree");
    expect(render(o({ environment: { ...env, branch: "silence/x", worktree: true } }))).toMatch(/>silence\/x<.*>Worktree</);
    expect(render(o({ environment: { ...env, commit: "a1b2c3d", worktree: true } }))).toMatch(/>No branch, at a1b2c3d<.*>Worktree</);
  });

  it("Connectors start folded and say how many are connected; unfolded, each with its state", () => {
    const list: SessionOverview["connectors"] = [{ name: "docs", status: "connected" }, { name: "<b>mail</b>", status: "needs_auth" }, { name: "db", status: "failed" }, { name: "slow", status: "connecting" }];
    const folded = render(o({ connectors: list }));
    expect(folded).toContain("1 connected");
    expect(folded).not.toContain("docs");
    expect(render(o({ connectors: [list[3]!] }))).toContain("Connecting…");
    expect(render(o({ connectors: [list[2]!] }))).toContain("0 connected");
    // A shared server is only reached for a call: not one of those that are connected.
    const shared = { name: "docs", status: "connected", shared: true } as const;
    expect(render(o({ connectors: [list[0]!, shared] }))).toContain("1 connected");
    expect(render(o({ connectors: [shared] }))).toContain("1 shared by 5ilence");

    vi.stubGlobal("localStorage", { getItem: (k: string) => (k === "silence.shell.connectorsOpen" ? "1" : null), setItem: noop });
    const open = render(o({ connectors: list }));
    const two = render(o({ connectors: [shared, { ...shared, name: "b", status: "failed" }] }));
    expect(two).toContain("Shared by 5ilence");
    expect(two).toContain("Failed");
    for (const s of ["docs", "&lt;b&gt;mail&lt;/b&gt;", "Connected", "Needs sign-in", "Failed", "Connecting…"]) expect(open).toContain(s);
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

  it("Background tasks (T-351.3): each that runs, with its time and Stop, then how the others ended", () => {
    const none = { running: [], finished: 0, failed: 0, stopped: 0 };
    expect(render(o({ background: none }))).toBe("");
    const running = [{ id: "a", kind: "command" as const, title: "Dev <b>server</b>", command: "npm run dev", since: Date.now() - 72_500 }, { id: "b", kind: "agent" as const, title: "Look around", since: Date.now() }];
    const html = render(o({ background: { ...none, running, finished: 27, failed: 4 } }));
    expect(parts(html)).toEqual(["Background tasks"]);
    for (const s of ["Dev &lt;b&gt;server&lt;/b&gt;", "npm run dev", "1m 12s", 'aria-label="Stop Look around"', "27 finished", "4 failed"]) expect(html).toContain(s);
    expect(html.match(/class="overview-stop"/g)).toHaveLength(2);
    expect(html).not.toContain("stopped");
    expect(render(o({ background: { ...none, stopped: 1 } }))).toContain("1 stopped");
    // A clock that was set back: not a negative time.
    expect(render(o({ background: { ...none, running: [{ ...running[1]!, since: Date.now() + 60_000 }] } }))).toContain(">0s<");

    vi.stubGlobal("localStorage", { getItem: () => "0", setItem: noop });
    expect(render(o({ background: { ...none, running, finished: 27 } }))).toContain("2 running");
    expect(render(o({ background: { ...none, finished: 27, failed: 1 } }))).toContain("27 finished");
  });

  it("folded parts say the least there is to know", () => {
    vi.stubGlobal("localStorage", { getItem: () => "0", setItem: noop });
    const html = render(o({ environment: { ...env, branch: "main" }, outputs: { files: view("a.md", "b.md") } }), [PR]);
    expect(html).not.toContain("<li");
    for (const s of [">main<", "2 files", "#7"]) expect(html).toContain(s);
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
