import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createdPr, firstPrUrl, GhError, parseView, PrWatch, rollupChecks, type GhRun } from "./prs.js";

const URL1 = "https://github.com/acme/app/pull/12";
const URL2 = "https://github.com/acme/app/pull/13";

function view(over: Record<string, unknown> = {}): string {
  return JSON.stringify({ number: 12, title: "feat: x", state: "OPEN", isDraft: false, mergeable: "MERGEABLE", statusCheckRollup: [], additions: 4, deletions: 1, ...over });
}

describe("createdPr", () => {
  it("takes the first PR URL printed by gh pr create", () => {
    expect(createdPr("cd app && gh pr create --base main --body-file b.md", `Creating pull request\n${URL1}\n`)).toEqual({ url: URL1, repo: "acme/app", number: 12 });
  });

  it("links a PR that already exists (failed create prints its URL)", () => {
    expect(createdPr("gh pr create --fill", `a pull request for branch "x" into branch "main" already exists:\n${URL2}`)?.number).toBe(13);
  });

  it("ignores commands that only read PRs and push hints without a number", () => {
    expect(createdPr("gh pr view 12", URL1)).toBeNull();
    expect(createdPr("gh pr list --json url", `${URL1}\n${URL2}`)).toBeNull();
    expect(createdPr("git push -u origin x", "remote: https://github.com/acme/app/pull/new/x")).toBeNull();
    expect(createdPr("echo gh-pr create", URL1)).toBeNull();
  });

  it("normalizes the URL (fragments, files tab)", () => {
    expect(firstPrUrl(`see ${URL1}/files#diff`)?.url).toBe(URL1);
    expect(firstPrUrl("https://github.com/acme/app/pull/12x")).toBeNull();
  });
});

describe("rollupChecks", () => {
  it("rolls check runs and statuses into one word", () => {
    expect(rollupChecks([])).toBe("none");
    expect(rollupChecks(null)).toBe("none");
    expect(rollupChecks([{ status: "COMPLETED", conclusion: "SUCCESS" }, { state: "SUCCESS" }])).toBe("pass");
    expect(rollupChecks([{ status: "IN_PROGRESS", conclusion: "" }, { status: "COMPLETED", conclusion: "SUCCESS" }])).toBe("pending");
    expect(rollupChecks([{ state: "PENDING" }])).toBe("pending");
    expect(rollupChecks([{ status: "IN_PROGRESS" }, { status: "COMPLETED", conclusion: "FAILURE" }])).toBe("fail");
    expect(rollupChecks([{ state: "ERROR" }])).toBe("fail");
    expect(rollupChecks([{ status: "COMPLETED", conclusion: "SKIPPED" }])).toBe("pass");
  });
});

describe("parseView", () => {
  it("maps gh fields", () => {
    expect(parseView(view({ state: "MERGED", mergeable: "CONFLICTING", isDraft: true }))).toMatchObject({ state: "merged", conflict: true, draft: true, additions: 4, deletions: 1 });
    expect(parseView("not json")).toBeNull();
    expect(parseView("{}")).toBeNull();
  });
});

describe("PrWatch", () => {
  let dir: string;
  let file: string;
  let calls: string[];
  let answer: (url: string) => Promise<string>;
  let made: PrWatch[];
  const mk = (o: Partial<ConstructorParameters<typeof PrWatch>[0]> = {}) => {
    const w = new PrWatch({ file, gh, ...o });
    made.push(w);
    return w;
  };
  const gh: GhRun = (args) => {
    calls.push(args[2]!);
    return answer(args[2]!);
  };

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "prs-"));
    file = path.join(dir, "prs.json");
    calls = [];
    answer = async () => view();
    made = [];
  });
  afterEach(async () => {
    for (const w of made) {
      w.stop();
      await w.settle();
    }
    await rm(dir, { recursive: true, force: true, maxRetries: 5 });
  });

  it("links, reads, notifies and persists", async () => {
    const w = mk({ file, gh, now: () => 1000 });
    const got: unknown[] = [];
    await w.subscribe((m, p) => got.push([m, p]));
    await w.link("s1", firstPrUrl(URL1)!);
    await w.settle();
    const [pr] = await w.list();
    expect(pr).toMatchObject({ url: URL1, title: "feat: x", state: "open", checks: "none", sessions: ["s1"], linked_at: 1000, checked_at: 1000 });
    expect(got.length).toBeGreaterThanOrEqual(2);
    expect(got.at(-1)).toEqual(["pr.changed", { prs: [expect.objectContaining({ url: URL1, title: "feat: x" })] }]);
    const saved = JSON.parse(await readFile(file, "utf8")) as { prs: unknown[] };
    expect(saved.prs).toHaveLength(1);
    const again = mk({ file, gh });
    expect((await again.list())[0]).toMatchObject({ url: URL1, title: "feat: x", sessions: ["s1"] });
    w.stop();
    again.stop();
  });

  it("links the same PR to a second chat once", async () => {
    const w = mk({ file, gh });
    await w.link("s1", firstPrUrl(URL1)!);
    await w.link("s2", firstPrUrl(URL1)!);
    await w.link("s2", firstPrUrl(URL1)!);
    expect((await w.list())[0]!.sessions).toEqual(["s1", "s2"]);
  });

  it("reads only open PRs of the chat whose turn ended", async () => {
    const w = mk({ file, gh });
    answer = async (u) => view({ state: u === URL1 ? "MERGED" : "OPEN" });
    await w.link("s1", firstPrUrl(URL1)!);
    await w.link("s1", firstPrUrl(URL2)!);
    await w.link("s2", firstPrUrl("https://github.com/acme/app/pull/14")!);
    calls = [];
    await w.turnEnded("s1");
    expect(calls).toEqual([URL2]);
  });

  it("keeps the last good read when gh fails, and clears the error on the next good read", async () => {
    const w = mk({ file, gh });
    await w.link("s1", firstPrUrl(URL1)!);
    answer = async () => {
      throw new GhError("gh is not installed", true);
    };
    await w.turnEnded("s1");
    expect((await w.list())[0]).toMatchObject({ title: "feat: x", error: "gh_missing" });
    answer = async () => view({ title: "back" });
    await w.turnEnded("s1");
    const [pr] = await w.list();
    expect(pr).toMatchObject({ title: "back" });
    expect(pr!.error).toBeUndefined();
  });

  it("polls on the pr-watch rhythm: 60 s busy, 5 min idle, 15 min after a quiet day", async () => {
    let t = 0;
    const w = mk({ file, gh, now: () => t, pollMs: 5 });
    const tick = async (at: number) => {
      t = at;
      calls = [];
      await new Promise((r) => setTimeout(r, 15));
      await w.settle();
      return calls.length > 0;
    };
    answer = async () => view({ mergeable: "UNKNOWN" });
    await w.link("s1", firstPrUrl(URL1)!);
    await w.subscribe(() => {});
    await w.settle();
    expect(await tick(30_000)).toBe(false);
    answer = async () => view({ statusCheckRollup: [{ status: "IN_PROGRESS" }] });
    expect(await tick(60_000)).toBe(true); // mergeability unknown → busy
    expect(await tick(120_000)).toBe(true); // checks running → busy
    answer = async () => view({ statusCheckRollup: [{ status: "COMPLETED", conclusion: "SUCCESS" }] });
    expect(await tick(180_000)).toBe(true);
    expect(await tick(240_000)).toBe(false); // idle: next read 5 min later
    expect(await tick(480_000)).toBe(true);
    const day = 180_000 + 24 * 3_600_000;
    expect(await tick(day)).toBe(true);
    expect(await tick(day + 6 * 60_000)).toBe(false); // quiet: 15 min
    expect(await tick(day + 16 * 60_000)).toBe(true);
    w.stop();
  });

  it("moves a chat's PRs to its new id", async () => {
    const w = mk({ file, gh });
    await w.link("old", firstPrUrl(URL1)!);
    await w.link("new", firstPrUrl(URL2)!);
    await w.link("old", firstPrUrl(URL2)!);
    await w.rename("old", "new");
    expect((await w.list()).map((p) => p.sessions)).toEqual([["new"], ["new"]]);
  });

  it("marks a failed read without dropping the record", async () => {
    const w = mk({ file, gh });
    answer = async () => {
      throw new GhError("HTTP 502", false);
    };
    await w.link("s1", firstPrUrl(URL1)!);
    expect((await w.list())[0]).toMatchObject({ url: URL1, error: "gh_failed" });
    expect((await w.list())[0]!.checked_at).toBeUndefined();
  });

  it("forgets deleted chats and drops PRs no chat points at", async () => {
    const w = mk({ file, gh });
    await w.link("s1", firstPrUrl(URL1)!);
    await w.link("s2", firstPrUrl(URL1)!);
    await w.link("s1", firstPrUrl(URL2)!);
    await w.forget(["s1"]);
    const prs = await w.list();
    expect(prs.map((p) => [p.url, p.sessions])).toEqual([[URL1, ["s2"]]]);
  });

  it("polls open PRs only while someone listens", async () => {
    let t = 0;
    const w = mk({ file, gh, pollMs: 10, now: () => t });
    await w.link("s1", firstPrUrl(URL1)!);
    t = 3_600_000;
    calls = [];
    await new Promise((r) => setTimeout(r, 40));
    expect(calls).toEqual([]);
    await w.subscribe(() => {});
    await new Promise((r) => setTimeout(r, 40));
    w.stop();
    await w.settle();
    expect(calls.length).toBeGreaterThanOrEqual(1);
  });

  it("ignores broken records in prs.json", async () => {
    const { writeFile } = await import("node:fs/promises");
    await writeFile(file, JSON.stringify({ prs: [{ url: "https://evil.example/pull/1", sessions: ["s"] }, { url: URL1, sessions: [] }, { url: URL2, sessions: ["s"], state: "weird" }] }));
    const w = mk({ file, gh });
    expect((await w.list()).map((p) => [p.url, p.state])).toEqual([[URL2, "open"]]);
  });
});
