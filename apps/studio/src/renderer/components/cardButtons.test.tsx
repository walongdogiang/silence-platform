import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { LangContext } from "../i18n";
import type { Diff } from "../models";
import type { ReviewLine } from "../reviewView";
import { DiffCard } from "./DiffCard";
import { ErrorCard } from "./ErrorCard";
import { ReviewCard } from "./ReviewCard";
import { WorktreeCard, type WorktreeView } from "./Worktree";

// One button system for every chat card (T-223): at most one main button (perm-allow), the rest outlined
// (perm-ghost), the one that destroys work red (danger), and no old .primary / .ghost / .icon-btn.
const noop = () => {};
const en = (node: JSX.Element) => renderToStaticMarkup(<LangContext.Provider value="en">{node}</LangContext.Provider>);
const w: WorktreeView = { path: "C:\\wt\\a", branch: "silence/a", base: "main", reason: "other_running" };
const diff = { path: "D:/p/a.ts", before: "a\n", after: "b\n" } as Diff;
const review: ReviewLine = { kind: "review", id: "r1", phase: "done", reviewer: "codex", cross: true, findings: [{ n: 1, level: "bug", file: "a.ts", scenario: "x" }] };
const count = (html: string, cls: string) => html.split(cls).length - 1;

const cards: { name: string; html: string; main: number; ghost: number }[] = [
  { name: "error with retry", html: en(<ErrorCard message="x" info={{ code: "CLI_AUTH", retryable: true } as never} onRetry={noop} onSwitchModel={noop} />), main: 1, ghost: 1 },
  { name: "error, switch model only", html: en(<ErrorCard message="x" info={{ code: "CLI_AUTH", retryable: false } as never} onSwitchModel={noop} />), main: 1, ghost: 0 },
  { name: "worktree merge card", html: en(<WorktreeCard w={w} files={[{ path: "a", added: 1, removed: 0 }]} commits={1} onMerge={noop} onKeep={noop} onDiscard={noop} />), main: 1, ghost: 2 },
  { name: "diff card", html: en(<DiffCard diff={diff} onApply={noop} onReject={noop} onShow={noop} />), main: 1, ghost: 1 },
  { name: "review finding", html: en(<ReviewCard line={review} sessionId="s1" />), main: 0, ghost: 2 },
];

describe("card buttons", () => {
  for (const c of cards) {
    it(`${c.name}: ${c.main} main, ${c.ghost} outlined, none of the old kinds`, () => {
      expect(count(c.html, "perm-allow")).toBe(c.main);
      expect(count(c.html, "perm-ghost")).toBe(c.ghost);
      for (const m of c.html.matchAll(/<button[^>]*class="([^"]*)"/g)) {
        const tokens = m[1]!.split(" ");
        if (tokens.some((x) => x.startsWith("diff-card-"))) continue; // header controls of the diff card (file name, open in panel)
        expect(tokens).toContain("perm-btn");
        expect(tokens).not.toContain("primary");
        expect(tokens).not.toContain("ghost");
        expect(tokens).not.toContain("icon-btn");
      }
    });
  }

  it("Discard is the only red outlined button and it has a label", () => {
    const html = cards[2]!.html;
    expect(count(html, "danger")).toBe(1);
    expect(html).toMatch(/perm-ghost danger sm[^>]*>Discard</);
  });

  it("Right / Wrong carry a text label next to the icon", () => {
    const html = cards[4]!.html;
    expect(html).toContain("</svg> Right</button>");
    expect(html).toContain("</svg> Wrong</button>");
  });
});
