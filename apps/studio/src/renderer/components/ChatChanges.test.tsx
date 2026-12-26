import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { LangContext, translator } from "../i18n";
import { prRow, prsNeedYou } from "../prBadge";
import type { PrInfo } from "../types";
import { ChatChanges } from "./ChatChanges";

const en = translator("en");
const noop = () => {};
const pr = (n: number, over: Partial<PrInfo> = {}): PrInfo => ({
  url: `https://github.com/acme/app/pull/${n}`,
  repo: "acme/app",
  number: n,
  title: `PR ${n}`,
  state: "open",
  draft: false,
  conflict: false,
  checks: "pass",
  additions: 2456,
  deletions: 202,
  sessions: ["s"],
  linked_at: n,
  checked_at: 1,
  ...over,
});
const texts = (p: PrInfo) => prRow(p, en).notes.map((n) => n.text);

describe("prRow (T-351.1)", () => {
  it("open: size and a CI dot, nothing else to say", () => {
    expect(prRow(pr(1), en)).toEqual({ word: "Open", size: true, dot: { kind: "pass", label: "CI passed" }, notes: [] });
    expect(prRow(pr(1, { checks: "none" }), en).dot).toBeUndefined();
  });

  it("conflict and CI are told apart: green checks stay green, both problems show", () => {
    const green = prRow(pr(1, { conflict: true }), en);
    expect(green.dot?.kind).toBe("pass");
    expect(green.notes).toEqual([{ text: "Merge conflicts", tone: "error" }]);
    expect(texts(pr(1, { conflict: true, checks: "fail", failed_checks: ["e2e 1/2", "unit"] }))).toEqual(["Merge conflicts", "CI failed (2): e2e 1/2"]);
  });

  it("failed CI names the check; without names (read by an older core) it still says so", () => {
    expect(texts(pr(1, { checks: "fail", failed_checks: ["unit"] }))).toEqual(["CI failed: unit"]);
    expect(texts(pr(1, { checks: "fail" }))).toEqual(["CI failed"]);
  });

  it("running, draft, finished, unread and unreadable PRs", () => {
    expect(prRow(pr(1, { checks: "pending" }), en)).toMatchObject({ dot: { kind: "pending", label: "CI running" }, notes: [{ text: "CI running" }] });
    expect(texts(pr(1, { draft: true }))).toEqual(["Draft"]);
    // GitHub keeps the conflict and the checks of a merged PR: they no longer matter.
    expect(prRow(pr(1, { state: "merged", conflict: true, checks: "fail" }), en)).toEqual({ word: "Merged", size: false, end: "Merged", notes: [] });
    expect(prRow(pr(1, { state: "closed" }), en).end).toBe("Closed");
    expect(prRow(pr(1, { checked_at: undefined }), en)).toMatchObject({ size: false, notes: [{ text: "Not read yet" }] });
    expect(texts(pr(1, { conflict: true, error: "gh_failed" }))).toEqual(["Merge conflicts", "Could not refresh"]);
  });

  it("needs you: a conflict or failed CI of a PR that is still open", () => {
    expect(prsNeedYou([pr(1), pr(2, { state: "merged", conflict: true })])).toBe(false);
    expect(prsNeedYou([pr(1), pr(2, { checks: "fail" })])).toBe(true);
  });
});

describe("ChatChanges", () => {
  const render = (prs: PrInfo[]) =>
    renderToStaticMarkup(
      <LangContext.Provider value="en">
        <ChatChanges prs={prs} ago={() => "2m"} onOpen={noop} />
      </LangContext.Provider>,
    );

  it("is not there without a PR", () => {
    expect(render([])).toBe("");
  });

  it("shows title, number, size and when it was read", () => {
    const html = render([pr(543, { title: "feat: <b>pictures</b>" })]);
    expect(html).toContain("feat: &lt;b&gt;pictures&lt;/b&gt;");
    expect(html).toContain("#543");
    expect(html).toContain("+2,456");
    expect(html).toContain("−202");
    expect(html).toContain("Checked 2m ago");
    expect(html).toContain('aria-label="CI passed"');
  });

  it("shows three PRs, the rest behind a button", () => {
    const html = render([1, 2, 3, 4, 5].map((n) => pr(n)));
    expect(html.match(/chat-pr-title/g)).toHaveLength(3);
    expect(html).toContain("Show 2 more");
  });

  it("a PR without a title shows its repo", () => {
    expect(render([pr(1, { title: "", checked_at: undefined })])).toContain(">acme/app</button>");
  });
});
