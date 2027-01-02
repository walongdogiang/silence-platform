import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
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

const verifyCard = (runs: CommandRuns, account: object = { email: "a@x.invalid" }, info: object = {}) =>
  en(
    <CommandContext.Provider value={{ runs, onShow: noop, onFix: noop, onSignIn: noop }}>
      <ErrorCard chat="s" message="x" info={{ code: "verify_required", retryable: false, detail: "", cli: "agy", account, ...info }} onRetry={noop} />
    </CommandContext.Provider>,
  );
/** What the main button says. */
const main = (html: string) => /perm-allow[^>]*>(?:<svg.*?<\/svg>)? ?([^<]+)/.exec(html)?.[1];
const idle = () => new CommandRuns(async () => ({}));

const cards: { name: string; html: string; main: number; ghost: number }[] = [
  { name: "error with retry", html: en(<ErrorCard message="x" info={{ code: "rate_limited", retryable: true, detail: "rate limited" }} onRetry={noop} />), main: 1, ghost: 0 },
  { name: "account to verify", html: verifyCard(idle()), main: 1, ghost: 1 },
  { name: "account of Settings to verify", html: verifyCard(idle(), { email: "a@x.invalid", saved: true }), main: 1, ghost: 1 },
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

  it("Verify comes first; once agy was opened Check does, and Retry once agy answered (T-417)", async () => {
    expect(main(verifyCard(idle()))).toBe("Verify");
    expect(verifyCard(idle())).toContain("a@x.invalid");
    const saved = verifyCard(idle(), { email: "a@x.invalid", saved: true });
    expect(main(saved)).toBe("Verify");
    expect(saved).toContain("sign in with a@x.invalid");
    expect(saved).not.toContain("terminal");
    const rpc: Array<[string, unknown]> = [];
    let said: object = { state: "refused", why: "login" };
    const runs = new CommandRuns(async (m, p) => {
      rpc.push([m, p]);
      return m === "accounts.verify_check" ? said : { state: "started", run: { run_id: (p as { run_id: string }).run_id, command: "agy", cwd: "C:/t", started_at: 1 } };
    }, () => 1);
    expect(await runs.verify("s", "agy", { email: "a@x.invalid" })).toBe("verify~1");
    expect(rpc).toEqual([["accounts.verify", { session_id: "s", run_id: "verify~1", cli: "agy", account: { email: "a@x.invalid" } }]]);
    expect(main(verifyCard(runs))).toBe("Check");
    expect(verifyCard(runs)).toContain("Show terminal");
    runs.exit("s", "verify~1", { code: 0, ms: 1 }); // it checks by itself
    expect(rpc.at(-1)).toEqual(["accounts.verify_check", { cli: "agy" }]);
    expect(verifyCard(runs)).toContain("Checking…");
    expect(verifyCard(runs)).not.toContain("Retry</button>");
    await vi.waitFor(() => expect(verifyCard(runs)).toContain("choose Retry in <code>agy</code> first"));
    expect(main(verifyCard(runs))).toBe("Verify");
    said = { state: "ok" };
    await runs.check("s", "agy");
    expect(verifyCard(runs)).toContain("Verified.");
    expect(main(verifyCard(runs))).toBe("Retry");
    runs.failed("s"); // the next turn fails again: its card knows of no check
    expect(verifyCard(runs)).not.toContain("Verified.");
    expect(main(verifyCard(runs))).toBe("Verify");
    const other = new CommandRuns(async () => ({ state: "other_account" }));
    expect(await other.verify("s", "agy", {})).toBeUndefined();
    expect(verifyCard(other)).toContain("another account now");
    // Also after a check that said "not yet".
    const later = new CommandRuns(async (m) => (m === "accounts.verify_check" ? { state: "refused", why: "verify" } : { state: "other_account" }));
    await later.check("s", "agy");
    expect(verifyCard(later)).toContain("Not yet");
    await later.verify("s", "agy", {});
    expect(verifyCard(later)).not.toContain("Not yet");
    expect(main(verifyCard(later))).toBe("Retry");
  });

  it("a check from before the terminal closed does not have the last word (T-417)", async () => {
    const answers: Array<(a: object) => void> = [];
    const runs = new CommandRuns((m) => (m === "accounts.verify_check" ? new Promise((r) => answers.push(r)) : Promise.resolve({})));
    const first = runs.check("s", "agy");
    void runs.check("s", "agy"); // as when the terminal closes
    answers[0]!({ state: "refused", why: "login" });
    await first;
    expect(runs.checked("s")).toEqual({ kind: "checking" });
    answers[1]!({ state: "ok" });
    await vi.waitFor(() => expect(runs.checked("s")).toEqual({ kind: "ok" }));
  });

  it("the terminal closes: asked also when the page was reloaded since, not when the chat goes away (T-417)", async () => {
    const asked: unknown[] = [];
    const run = { run_id: "verify~1", command: "agy", cwd: "C:/t", started_at: 1, output: "", tail: [] };
    const runs = new CommandRuns(async (m, p) => (m === "terminal.runs" ? { runs: [run] } : (asked.push([m, p]), { state: "ok" })));
    runs.exit("s", "verify~1", { code: -1, ms: 1, stopped: true });
    await runs.load("s");
    expect(runs.checked("s")).toBeUndefined();
    const again = new CommandRuns(async (m, p) => (m === "terminal.runs" ? { runs: [run] } : (asked.push([m, p]), { state: "ok" })));
    again.exit("s", "verify~1", { code: 0, ms: 1 });
    await vi.waitFor(() => expect(again.checked("s")).toEqual({ kind: "ok" }));
    expect(asked).toEqual([["accounts.verify_check", { cli: "agy" }]]);
  });

  it("signed out: Sign in first, then Retry; not for a key in place of the login, nor an AI without accounts (T-437.2)", () => {
    const out = (more: object = {}) => verifyCard(idle(), {}, { code: "auth_required", detail: "login required", ...more });
    for (const cli of ["claude", "codex", "agy"]) {
      expect(main(out({ cli })), cli).toBe("Sign in");
      expect(out({ cli })).toContain("Choose Use on the one you want");
      expect(out({ cli })).toContain("Retry");
    }
    expect(main(out({ detail: "add it again in Settings → Accounts" }))).toBe("Sign in");
    expect(out({ cli: "claude", detail: 'Claude is using credential source "apiKeyHelper", not the subscription login' })).not.toContain("Sign in</button>");
    expect(out({ cli: "mine" })).not.toContain("Sign in</button>");
  });

  it("Right / Wrong carry a text label next to the icon", () => {
    const html = cards.find((c) => c.name === "review finding")!.html;
    expect(html).toContain("</svg> Right</button>");
    expect(html).toContain("</svg> Wrong</button>");
  });
});
