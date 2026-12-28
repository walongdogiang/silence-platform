import { mkdtemp, open, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createdPr, firstPrUrl, GhError, githubRepos, parsePrInput, parseView, PrWatch, PR_FRESH_MS, readChecks, type GhRun } from "./prs.js";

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

describe("parsePrInput (T-194)", () => {
  it("takes one pasted PR link, with or without scheme, www, a tab or a fragment", () => {
    const want = { url: URL1, repo: "acme/app", number: 12 };
    for (const t of [URL1, `  ${URL1}\n`, "github.com/acme/app/pull/12", "http://www.github.com/acme/app/pull/12", `${URL1}/files`, `${URL1}#issuecomment-1`, `${URL1}?w=1`]) {
      expect(parsePrInput(t), t).toEqual(want);
    }
  });
  it("refuses anything else", () => {
    for (const t of ["", "acme/app#12", "https://github.com/acme/app/issues/12", "https://github.com/acme/app/pull/", "https://gitlab.com/acme/app/pull/12", "https://github.com.evil.io/acme/app/pull/12", `see ${URL1}`, `${URL1} ${URL2}`, "https://github.com/acme/app/pull/12x"]) {
      expect(parsePrInput(t), t).toBeNull();
    }
  });
});

describe("githubRepos (T-194)", () => {
  it("reads https, ssh and scp remotes once each, and skips other hosts", () => {
    const out = [
      "origin\thttps://github.com/me/app.git (fetch)",
      "origin\thttps://github.com/me/app.git (push)",
      "upstream\tgit@github.com:Acme/app.git (fetch)",
      "mirror\tssh://git@github.com/acme/APP (fetch)",
      "lab\thttps://gitlab.com/acme/app.git (fetch)",
      "",
    ].join("\r\n");
    expect(githubRepos(out)).toEqual(["me/app", "Acme/app"]);
  });
});

const rollupChecks = (r: unknown) => readChecks(r).checks;

describe("readChecks", () => {
  const job = (run: number, name: string, conclusion: string, startedAt: string) => ({ name, conclusion, status: "COMPLETED", startedAt, detailsUrl: `https://github.com/acme/app/actions/runs/${run}/job/1` });
  it("names the failed checks on one line, commit statuses too", () => {
    expect(readChecks([job(1, "unit", "SUCCESS", "2026-01-01T00:00:00Z"), job(1, "e2e\n(1/2)", "FAILURE", "2026-01-01T00:00:00Z"), { context: "deploy", state: "ERROR" }, { status: "IN_PROGRESS", name: "lint" }])).toEqual({ checks: "fail", failed: ["e2e (1/2)", "deploy"] });
    expect(readChecks([{ name: "x".repeat(200), conclusion: "FAILURE" }]).failed[0]).toHaveLength(80);
  });
  it("counts only the latest attempt of a job, in any order", () => {
    const red = job(1, "e2e", "FAILURE", "2026-01-01T00:00:00Z");
    const green = job(1, "e2e", "SUCCESS", "2026-01-01T00:10:00Z");
    expect(readChecks([red, green])).toEqual({ checks: "pass", failed: [] });
    expect(readChecks([green, red])).toEqual({ checks: "pass", failed: [] });
  });
  it("never lets a green run hide a red one of another workflow run", () => {
    expect(readChecks([job(1, "e2e", "FAILURE", "2026-01-01T00:00:00Z"), job(2, "e2e", "SUCCESS", "2026-01-01T00:10:00Z")])).toEqual({ checks: "fail", failed: ["e2e"] });
  });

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

  it("attach reads the PR first and stores only a PR gh can read (T-194)", async () => {
    const w = mk({ file, gh, now: () => 5000 });
    const got: unknown[] = [];
    await w.subscribe((m, p) => got.push([m, p]));
    await w.settle();
    answer = async () => Promise.reject(new GhError("GraphQL: Could not resolve to a PullRequest with the number of 12.", false));
    await expect(w.attach("s1", firstPrUrl(URL1)!)).resolves.toEqual({ ok: false, reason: "not_found" });
    answer = async () => Promise.reject(new GhError("gh is not installed", true));
    await expect(w.attach("s1", firstPrUrl(URL1)!)).resolves.toEqual({ ok: false, reason: "gh_missing" });
    answer = async () => Promise.reject(new GhError("HTTP 502", false));
    await expect(w.attach("s1", firstPrUrl(URL1)!)).resolves.toEqual({ ok: false, reason: "gh_failed" });
    answer = async () => "not json";
    await expect(w.attach("s1", firstPrUrl(URL1)!)).resolves.toEqual({ ok: false, reason: "gh_failed" });
    expect(await w.list()).toEqual([]);
    expect(got).toEqual([]);

    answer = async () => view({ url: URL1 });
    const res = await w.attach("s1", firstPrUrl(URL1)!);
    expect(res).toMatchObject({ ok: true, pr: { url: URL1, title: "feat: x", sessions: ["s1"], linked_at: 5000, checked_at: 5000 } });
    expect(got.at(-1)).toEqual(["pr.changed", { prs: [expect.objectContaining({ url: URL1 })] }]);
    const n = calls.length;
    await expect(w.attach("s1", firstPrUrl(URL1)!)).resolves.toMatchObject({ ok: true, already: true });
    expect(calls.length).toBe(n);
  });

  it("attach keys the PR on GitHub's own link, so another spelling joins the same record (T-194)", async () => {
    const w = mk({ file, gh });
    await w.link("s1", firstPrUrl(URL1)!);
    answer = async () => view({ url: URL1 });
    await expect(w.attach("s2", parsePrInput("https://github.com/Acme/App/pull/12")!)).resolves.toMatchObject({ ok: true, pr: { url: URL1 } });
    await expect(w.attach("s2", parsePrInput("https://github.com/ACME/app/pull/12")!)).resolves.toMatchObject({ ok: true, already: true });
    const prs = await w.list();
    expect(prs).toHaveLength(1);
    expect(prs[0]!.sessions).toEqual(["s1", "s2"]);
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

  it("refresh reads the chat's open PRs, at most once per 30 seconds unless forced (T-351.1)", async () => {
    let now = 1_000_000;
    const w = mk({ now: () => now });
    await w.link("s1", firstPrUrl(URL1)!);
    await w.link("s1", firstPrUrl(URL2)!);
    await w.link("s2", firstPrUrl("https://github.com/acme/app/pull/14")!);
    calls = [];
    now += PR_FRESH_MS - 1;
    await w.refresh("s1");
    expect(calls).toEqual([]);
    await w.refresh("s1", { url: URL2, force: true });
    expect(calls).toEqual([URL2]);
    now += 1;
    await w.refresh("s1");
    expect(calls).toEqual([URL2, URL1]);
    // A read that failed counts too: coming back to the window does not ask again and again.
    answer = async () => Promise.reject(new GhError("offline", false));
    now += PR_FRESH_MS;
    calls = [];
    await w.refresh("s1");
    await w.refresh("s1");
    expect(calls).toEqual([URL1, URL2]);
    await w.refresh("nobody", { force: true });
    expect(calls).toHaveLength(2);
  });

  it("a merge reads the other open PRs of that repo once (T-351.1)", async () => {
    const other = "https://github.com/acme/other/pull/1";
    const w = mk();
    await w.link("s1", firstPrUrl(URL1)!);
    await w.link("s2", firstPrUrl(URL2)!);
    await w.link("s1", firstPrUrl(other)!);
    calls = [];
    answer = async (u) => (u === URL1 ? view({ state: "MERGED" }) : view({ mergeable: "CONFLICTING" }));
    await w.refresh("s1", { url: URL1, force: true });
    expect(calls).toEqual([URL1, URL2]);
    expect((await w.list()).find((p) => p.url === URL2)).toMatchObject({ conflict: true });
    await w.refresh("s1", { url: URL1, force: true });
    expect(calls).toHaveLength(2);
  });

  it("keeps the last known conflict while GitHub works it out, and tells when only the read time moved (T-351.1)", async () => {
    let now = 1000;
    const w = mk({ now: () => now });
    const got: { prs: { checked_at?: number }[] }[] = [];
    await w.subscribe((_m, p) => got.push(p as (typeof got)[number]));
    answer = async () => view({ mergeable: "CONFLICTING", statusCheckRollup: [{ name: "unit", conclusion: "FAILURE" }] });
    await w.link("s1", firstPrUrl(URL1)!);
    expect((await w.list())[0]).toMatchObject({ conflict: true, checks: "fail", failed_checks: ["unit"] });
    await w.settle();
    expect((await mk().list())[0]).toMatchObject({ failed_checks: ["unit"] });
    answer = async () => view({ mergeable: "UNKNOWN" });
    await w.refresh("s1", { force: true });
    expect((await w.list())[0]).toMatchObject({ conflict: true, checks: "none" });
    expect((await w.list())[0]).not.toHaveProperty("failed_checks");
    now = 9000;
    await w.refresh("s1", { force: true });
    expect(got.at(-1)!.prs[0]!.checked_at).toBe(9000);
    answer = async () => view();
    await w.refresh("s1", { force: true });
    expect((await w.list())[0]).toMatchObject({ conflict: false });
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

  it("the answer to a new client goes out before what its first read finds (T-351.5)", async () => {
    const before = mk({ file, gh });
    await before.link("s1", firstPrUrl(URL1)!);
    await before.settle();
    const w = mk({ file, gh }); // a core that starts reads every open PR at once
    answer = async () => Promise.reject(new Error("no"));
    const order: string[] = [];
    await w.subscribe(() => order.push("changed")).then(async (list) => {
      await new Promise((r) => queueMicrotask(() => r(null))); // the way of the answer to the client
      order.push(`list ${list[0]!.error ?? "ok"}`);
    });
    await new Promise((r) => setTimeout(r, 20));
    await w.settle();
    expect(order).toEqual(["list ok", "changed"]);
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

  it.skipIf(process.platform !== "win32")("keeps a PR linked while something else has the file open", async () => {
    const w = mk({ file, gh });
    await w.link("s1", firstPrUrl(URL1)!);
    await w.settle();
    const reader = await open(file, "r");
    setTimeout(() => void reader.close(), 150);
    await w.link("s1", firstPrUrl(URL2)!);
    await w.settle();
    expect(await readFile(file, "utf8")).toContain(URL2);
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

  it("detach takes a PR off one chat; the last chat takes it out of the book, also on disk (T-259)", async () => {
    const w = mk({ file, gh });
    await w.link("s1", firstPrUrl(URL1)!);
    await w.link("s2", firstPrUrl(URL1)!);
    await w.link("s1", firstPrUrl(URL2)!);
    const got: { prs: { url: string }[] }[] = [];
    await w.subscribe((_m, p) => got.push(p as { prs: { url: string }[] }));
    await w.settle();
    got.length = 0;

    await expect(w.detach("s1", URL1)).resolves.toEqual({ detached: true });
    expect((await w.list()).map((p) => [p.url, p.sessions])).toEqual([[URL1, ["s2"]], [URL2, ["s1"]]]);
    await expect(w.detach("s2", URL1)).resolves.toEqual({ detached: true });
    expect(got.map((g) => g.prs.map((p) => p.url))).toEqual([[URL1, URL2], [URL2]]);
    await w.settle();
    expect((await mk().list()).map((p) => p.url)).toEqual([URL2]);

    // Not this chat's PR, or a PR nobody has: nothing changes, nobody is told.
    await expect(w.detach("s2", URL2)).resolves.toEqual({ detached: false });
    await expect(w.detach("s1", URL1)).resolves.toEqual({ detached: false });
    expect(got).toHaveLength(2);
  });

  it("a PR detached while gh reads it stays gone; attached again meanwhile it keeps its own read (T-259)", async () => {
    const w = mk({ file, gh });
    let finish: (raw: string) => void = () => {};
    const slow = () => new Promise<string>((r) => (finish = r));
    answer = slow;
    const linked = w.link("s1", firstPrUrl(URL1)!);
    while (!calls.length) await new Promise((r) => setTimeout(r, 1));
    await expect(w.detach("s1", URL1)).resolves.toEqual({ detached: true });
    finish(view());
    await linked;
    expect(await w.list()).toEqual([]);

    calls = [];
    const again = w.link("s1", firstPrUrl(URL1)!);
    while (!calls.length) await new Promise((r) => setTimeout(r, 1));
    await w.detach("s1", URL1);
    answer = async () => view({ url: URL1, title: "new" });
    await expect(w.attach("s1", firstPrUrl(URL1)!)).resolves.toMatchObject({ ok: true, pr: { title: "new" } });
    const got: unknown[] = [];
    await w.subscribe((m) => got.push(m));
    finish("not json");
    await again;
    await w.settle();
    expect(got).toEqual([]);
    expect(await w.list()).toEqual([expect.objectContaining({ title: "new", sessions: ["s1"] })]);
    expect((await w.list())[0]!.error).toBeUndefined();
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
