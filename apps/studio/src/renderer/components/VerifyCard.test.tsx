import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { LangContext, translator } from "../i18n";
import type { ChatLine } from "../models";
import { ChatPane } from "./ChatPane";
import { checkTime, VerifyCard, verifyTitle, type VerifyLine } from "./VerifyCard";

const noop = () => {};
const en = translator("en");

const round = (r: number, ok: boolean, final: boolean): VerifyLine => ({
  kind: "verify",
  ok,
  round: r,
  final,
  source: "user",
  changed: 2,
  checks: ok
    ? [{ command: "npm test", ok: true, ms: 1200, output: "" }]
    : [
        { command: "npm test", ok: false, ms: 3400, output: "1 failed: expected 2 got 3" },
        { command: "npm run lint", ok: false, skipped: "declined", ms: 0, output: "" },
      ],
});

const html = (rounds: VerifyLine[]) =>
  renderToStaticMarkup(
    <LangContext.Provider value="en">
      <VerifyCard rounds={rounds} />
    </LangContext.Provider>,
  );

describe("VerifyCard", () => {
  it("titles each state", () => {
    expect(verifyTitle(round(0, true, true), en)).toBe("Checks passed");
    expect(verifyTitle(round(0, false, false), en)).toBe("Checks failed, the agent is fixing it (round 1 of 2)");
    expect(verifyTitle(round(2, false, true), en)).toBe("Checks still fail after 2 fix round(s)");
    expect(verifyTitle(round(1, true, true), en)).toBe("Checks passed after 1 fix round(s)");
  });

  it("lists checks with status and time; failing output is folded; skipped says why", () => {
    const out = html([round(0, false, true)]);
    expect(out).toContain("verify-fail");
    expect(out).toContain("<code>npm test</code>");
    expect(out).toContain("3.4s");
    expect(out).toContain("<details><summary>Output</summary><pre>1 failed: expected 2 got 3</pre></details>");
    expect(out).toContain("not run: you declined it");
    expect(out).toContain("2 changed file(s) · your verify.yaml");
  });

  it("folds earlier rounds under the latest", () => {
    const out = html([round(0, false, false), round(1, true, true)]);
    expect(out).toContain("Checks passed after 1 fix round(s)");
    expect(out).toContain("Earlier rounds (1)");
  });

  // T-320: a check that did not run is not a pass, though the core sends `ok` (nothing failed).
  const passed = { command: "npm test", ok: true, ms: 1200, output: "" };
  const skipped = (why: string, command = "npm run lint") => ({ command, ok: false, skipped: why, ms: 0, output: "" });
  const of = (checks: VerifyLine["checks"], r = 0): VerifyLine => ({ ...round(r, true, true), checks });

  it("all skipped: says nothing was checked, without the pass colour or icon, and why for each command", () => {
    const out = html([of([skipped("declined"), skipped("needs approval: the rule Bash(npm:*) asks (unattended)", "npm test"), skipped("needs approval (unattended)", "npm run e2e"), skipped("expired", "npm run build")])]);
    expect(out).toContain("<strong>Nothing was checked</strong>");
    expect(out).not.toContain("passed");
    expect(out).not.toContain("verify-ok");
    expect(out).not.toContain("lucide-circle-check");
    expect(out).toContain("not run: you declined it");
    expect(out).toContain("not run: your rule Bash(npm:*) asks first, nobody was watching");
    expect(out).toContain("not run: needs approval, nobody was watching");
    expect(out).toContain("not run: the approval expired");
  });

  it("partly skipped: counts what passed and what did not run, without the pass colour", () => {
    const out = html([of([passed, skipped("declined")])]);
    expect(out).toContain("<strong>1 check(s) passed, 1 not run</strong>");
    expect(out).toContain("verify-partial");
    expect(out).not.toContain("verify-ok");
  });

  it("skipped after a fix round: does not say the fix passed", () => {
    expect(verifyTitle(of([skipped("declined")], 1), en)).toBe("Not checked again after 1 fix round(s)");
    expect(verifyTitle(of([passed, skipped("declined")], 2), en)).toBe("1 check(s) passed, 1 not run, after 2 fix round(s)");
  });

  it("all passed, or one failed next to a skipped one: as before", () => {
    const ok = html([of([passed])]);
    expect(ok).toContain("verify-ok");
    expect(ok).toContain("<strong>Checks passed</strong>");
    const fail = html([round(0, false, true)]);
    expect(fail).toContain("verify-fail");
    expect(fail).toContain("<strong>Checks failed</strong>");
  });

  it("formats durations", () => {
    expect(checkTime(400)).toBe("0.4s");
    expect(checkTime(12_000)).toBe("12s");
    expect(checkTime(125_000)).toBe("2m 05s");
  });
});

describe("checks in the chat", () => {
  it("shows the card in the turn and starts the fix answer as a new paragraph", () => {
    const lines: ChatLine[] = [
      { kind: "user", text: "fix it" },
      { kind: "token", text: "Done." },
      round(0, false, false),
      { kind: "token", text: "Fixed the test." },
      round(1, true, true),
      { kind: "worked", ms: 1000, at: 1 },
    ];
    const out = renderToStaticMarkup(
      <LangContext.Provider value="en">
        <ChatPane lines={lines} plan={null} perm={null} diff={null} sessionId="s" hasSession wsName="demo" onApprovePlan={noop} onRevisePlan={noop} onShowDiff={noop} />
      </LangContext.Provider>,
    );
    expect(out).toContain("Checks passed after 1 fix round(s)");
    expect(out).toMatch(/<p>Done\.<\/p>\s*<p>Fixed the test\.<\/p>/);
  });
});
