import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ChatHistoryPanel } from "./components/ChatHistoryPanel";
import { LangContext, translator } from "./i18n";
import type { ChatThread } from "./models";
import { prKind, prsByThread, prTip, PR_TONE, sortPrs } from "./prBadge";
import type { PrInfo } from "./types";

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
  additions: 3,
  deletions: 1,
  sessions: ["s-a"],
  linked_at: n,
  checked_at: 1,
  ...over,
});
const thread = (id: string): ChatThread => ({ id, sessionId: `s-${id}`, workspace: "D:/w", title: `Chat ${id}`, preview: "", updatedAt: Date.now(), lines: [], started: true });

describe("prKind", () => {
  it("picks one word per PR in a fixed order", () => {
    expect(prKind(pr(1, { state: "merged", conflict: true }))).toBe("merged");
    expect(prKind(pr(1, { state: "closed" }))).toBe("closed");
    expect(prKind(pr(1, { conflict: true, checks: "fail" }))).toBe("conflict");
    expect(prKind(pr(1, { checks: "fail", draft: true }))).toBe("ci_failed");
    expect(prKind(pr(1, { draft: true, checks: "pending" }))).toBe("draft");
    expect(prKind(pr(1, { checks: "pending" }))).toBe("ci_running");
    expect(prKind(pr(1))).toBe("open");
    expect([PR_TONE.merged, PR_TONE.conflict, PR_TONE.open, PR_TONE.draft]).toEqual(["merged", "error", "ok", "muted"]);
  });
});

describe("sortPrs / prsByThread", () => {
  it("puts what needs you first, then the newest link", () => {
    const list = sortPrs([pr(1, { state: "merged" }), pr(2), pr(3, { checks: "fail" }), pr(4)]);
    expect(list.map((p) => p.number)).toEqual([3, 4, 2, 1]);
  });

  it("maps core chat ids to thread ids", () => {
    const out = prsByThread([thread("a"), thread("b")], [pr(1), pr(2, { sessions: ["s-a", "s-b"] }), pr(3, { sessions: ["other"] })]);
    expect(Object.keys(out)).toEqual(["a", "b"]);
    expect(out.a!.map((p) => p.number)).toEqual([2, 1]);
    expect(out.b!.map((p) => p.number)).toEqual([2]);
  });
});

describe("prTip", () => {
  it("one PR: number, title, repo, state, size", () => {
    expect(prTip([pr(7, { title: "feat: x", conflict: true })], en)).toBe("#7 feat: x · acme/app · Conflict · +3 −1 — Click to open on GitHub");
  });

  it("says when a PR was never read or the last read failed", () => {
    expect(prTip([pr(7, { checked_at: undefined, title: "" })], en)).toBe("#7 · acme/app · Not read yet — Click to open on GitHub");
    expect(prTip([pr(7, { error: "gh_failed" })], en)).toContain("Open · Could not refresh");
  });

  it("several PRs: count and each state", () => {
    expect(prTip([pr(9, { checks: "fail" }), pr(7, { state: "merged" })], en)).toBe("2 PRs · #9 CI failed · #7 Merged — Click to open on GitHub");
  });
});

describe("ChatHistoryPanel PR badge", () => {
  const render = (prs?: Record<string, PrInfo[]>) =>
    renderToStaticMarkup(
      <LangContext.Provider value="en">
        <ChatHistoryPanel width={220} onResize={() => {}} onReset={() => {}} workspace="D:/w" threads={[thread("a")]} activeId="" prs={prs} onNewChat={noop} onSelect={noop} onDelete={noop} onRename={noop} onCustomize={noop} />
      </LangContext.Provider>,
    );

  it("shows the main PR's number, its colour and +n, outside the row's open button", () => {
    const out = render({ a: [pr(9, { state: "merged" }), pr(7)] });
    expect(out).toContain('class="history-pr tone-merged"');
    expect(out).toContain("<span>#9</span>");
    expect(out).toContain('class="history-pr-more">+1</span>');
    expect(out).toMatch(/<\/button><button type="button" class="history-more"[\s\S]*<\/button><button type="button" class="history-pr/);
  });

  it("draws nothing for a chat without PRs", () => {
    expect(render()).not.toContain("history-pr");
    expect(render({})).not.toContain("history-pr");
  });
});
