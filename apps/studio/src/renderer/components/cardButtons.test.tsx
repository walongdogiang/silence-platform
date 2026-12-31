import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { LangContext } from "../i18n";
import type { Diff } from "../models";
import type { ReviewLine } from "../reviewView";
import { DiffCard } from "./DiffCard";
import { CommandContext, CommandRuns } from "../runs";
import { ErrorCard } from "./ErrorCard";
import { ReviewCard } from "./ReviewCard";

// One button system for every chat card (T-223): at most one main button (perm-allow), the rest grey
// (perm-ghost), the one that destroys work red (danger), and no old .primary / .ghost / .icon-btn.
const noop = () => {};
const en = (node: JSX.Element) => renderToStaticMarkup(<LangContext.Provider value="en">{node}</LangContext.Provider>);
const diff = { path: "D:/p/a.ts", before: "a\n", after: "b\n" } as Diff;
const review: ReviewLine = { kind: "review", id: "r1", phase: "done", reviewer: "codex", cross: true, findings: [{ n: 1, level: "bug", file: "a.ts", scenario: "x" }] };
const count = (html: string, cls: string) => html.split(cls).length - 1;

const verifyCard = (runs: CommandRuns, account: object = { email: "a@x.invalid" }) =>
  en(
    <CommandContext.Provider value={{ runs, onShow: noop, onFix: noop }}>
      <ErrorCard chat="s" message="x" info={{ code: "verify_required", retryable: false, detail: "", cli: "agy", account }} onRetry={noop} />
    </CommandContext.Provider>,
  );
const idle = () => new CommandRuns(async () => ({}));

const cards: { name: string; html: string; main: number; ghost: number }[] = [
  { name: "error with retry", html: en(<ErrorCard message="x" info={{ code: "rate_limited", retryable: true, detail: "rate limited" }} onRetry={noop} />), main: 1, ghost: 0 },
  { name: "account to verify", html: verifyCard(idle()), main: 1, ghost: 1 },
  { name: "account of Settings to verify", html: verifyCard(idle(), { email: "a@x.invalid", saved: true }), main: 1, ghost: 0 },
  { name: "diff card (already written: no buttons)", html: en(<DiffCard diff={diff} onShow={noop} />), main: 0, ghost: 0 },
  { name: "review finding", html: en(<ReviewCard line={review} sessionId="s1" />), main: 0, ghost: 2 },
];

describe("card buttons", () => {
  for (const c of cards) {
    it(`${c.name}: ${c.main} main, ${c.ghost} grey, none of the old kinds`, () => {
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

  it("Verify comes first; once agy was opened, Retry does (T-417)", async () => {
    const main = (html: string) => /perm-allow[^>]*>(?:<svg.*?<\/svg>)? ([^<]+)/.exec(html)?.[1];
    expect(main(verifyCard(idle()))).toBe("Verify");
    expect(verifyCard(idle())).toContain("a@x.invalid");
    const saved = verifyCard(idle(), { email: "a@x.invalid", saved: true });
    expect(main(saved)).toBe("Retry");
    expect(saved).toContain("sign in there with a@x.invalid");
    const rpc: Array<[string, unknown]> = [];
    const runs = new CommandRuns(async (m, p) => (rpc.push([m, p]), { state: "started", run: { run_id: (p as { run_id: string }).run_id, command: "agy", cwd: "C:/t", started_at: 1 } }), () => 1);
    expect(await runs.verify("s", "agy", { email: "a@x.invalid" })).toBe("verify~1");
    expect(rpc).toEqual([["accounts.verify", { session_id: "s", run_id: "verify~1", cli: "agy", account: { email: "a@x.invalid" } }]]);
    expect(main(verifyCard(runs))).toBe("Retry");
    expect(verifyCard(runs)).toContain("Show terminal");
    runs.exit("s", "verify~1", { code: 0, ms: 1 });
    expect(verifyCard(runs)).toContain("</svg> Verify</button>");
    const other = new CommandRuns(async () => ({ state: "other_account" }));
    expect(await other.verify("s", "agy", {})).toBeUndefined();
    expect(verifyCard(other)).toContain("another account now");
  });

  it("Right / Wrong carry a text label next to the icon", () => {
    const html = cards.find((c) => c.name === "review finding")!.html;
    expect(html).toContain("</svg> Right</button>");
    expect(html).toContain("</svg> Wrong</button>");
  });
});
