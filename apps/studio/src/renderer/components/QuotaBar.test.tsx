import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { getAis } from "../ais";
import { LangContext, translator } from "../i18n";
import type { QuotaMap } from "../quotaState";
import type { AccountView, AiLimits, CliId, LimitWait } from "../types";
import { otherAccounts, QuotaBar } from "./QuotaBar";

const now = new Date(2026, 11, 7, 10, 0).getTime();
const outs = (quota: QuotaMap): AiLimits => Object.fromEntries(Object.entries(quota).map(([cli, q]) => [cli, { out: { at: q.at, ...(q.resetsAt !== undefined ? { resets_at: q.resetsAt } : {}) } }]));
const html = (cli: CliId, quota: QuotaMap, more: { accounts?: AccountView[]; switching?: boolean; error?: string; hidden?: boolean; wait?: LimitWait; limits?: AiLimits } = {}) =>
  renderToStaticMarkup(
    <LangContext.Provider value="en">
      <QuotaBar cli={cli} clis={getAis().ais} now={now} onSwitch={() => {}} onDismiss={() => {}} {...more} limits={{ ...outs(quota), ...more.limits }} />
    </LangContext.Provider>,
  );

describe("QuotaBar (T-103.7)", () => {
  it("nothing while the chat's AI has quota, or after its reset time", () => {
    expect(html("claude", {})).toBe("");
    expect(html("claude", { codex: { at: 0 } })).toBe("");
    expect(html("claude", { claude: { at: 0, resetsAt: now - 1 } })).toBe("");
  });

  it("names the AI and its reset, offers the two other AIs, sends nothing by itself", () => {
    const out = html("claude", { claude: { at: 0, resetsAt: now + 5 * 3600_000 } });
    expect(out).toContain("Claude usage limit reached · resets 3:00 PM");
    expect(out).toContain("Switch to Codex");
    expect(out).toContain("Switch to Antigravity");
    expect(out).not.toContain("Switch to Claude");
  });

  it("an AI that is out too keeps its button, with a note", () => {
    const out = html("codex", { codex: { at: 0 }, agy: { at: 0 }, claude: { at: 0, resetsAt: now + 3600_000 } });
    expect(out).toContain("Codex usage limit reached<");
    expect(out).toContain("Switch to Claude<span class=\"muted\"> (also out · resets 11:00 AM)</span>");
    expect(out).toContain("(also out)");
    expect(out).not.toContain("disabled");
  });

  it("offers the AI's other saved accounts before the other AIs, three at most (T-227.2)", () => {
    const accounts = ["Work", "Home", "Lab", "Old"].map((label) => ({ id: label, label, active: false }));
    const out = html("codex", { codex: { at: 0 } }, { accounts });
    expect(out).toContain("Use Work");
    expect(out).toContain("Use Lab");
    expect(out).not.toContain("Use Old");
    expect(out.indexOf("Use Work")).toBeLessThan(out.indexOf("Switch to Claude"));
  });

  it("offers the way back to the terminal's sign-in, also with many accounts (T-227.3)", () => {
    const t = translator("en");
    const saved = ["b", "c", "d"].map((id) => ({ id, label: id, active: false }));
    const at = (shared: { active: boolean; email?: string; signedOut?: boolean; same?: string }, accounts: AccountView[]) => otherAccounts({ cli: "claude", supported: true, busy: 0, accounts, shared }, t).map((a) => a.id);
    expect(at({ active: false, email: "a@x.invalid" }, [{ ...saved[0]!, active: true }])).toEqual(["shared"]);
    expect(at({ active: false }, saved)).toEqual(["b", "c", "shared"]);
    expect(at({ active: true }, saved)).toEqual(["b", "c", "d"]);
    expect(at({ active: false, signedOut: true }, saved)).toEqual(["b", "c", "d"]);
    // One person in the terminal and in Settings: one limit, so offered once, and not at all from one to the other (T-437.1).
    expect(at({ active: true, same: "b" }, saved)).toEqual(["c", "d"]);
    expect(at({ active: false, same: "b" }, [{ ...saved[0]!, active: true }, saved[1]!])).toEqual(["c"]);
    expect(at({ active: false, same: "b" }, saved)).toEqual(["b", "c", "d"]);
    expect(at({ active: false, same: "b" }, [{ ...saved[0]!, broken: true }, { ...saved[1]!, active: true }])).toEqual(["shared"]);
  });

  it("a chat that waits: Try again always, Cancel while it goes on by itself, and it cannot be hidden (T-415.1)", () => {
    const at = now + 3600_000;
    const waits = html("claude", { claude: { at: 0, resetsAt: at } }, { wait: { cli: "claude", resets_at: at, at }, hidden: true });
    for (const x of ["continues by itself at 11:00 AM", "Try again", "Cancel", "Continue with Codex"]) expect(waits).toContain(x);
    expect(waits).not.toContain("Hide until");
    expect(waits, "it would fail before the reset").not.toContain("perm-allow");
    const reset = html("claude", {}, { wait: { cli: "claude", resets_at: now - 1, off: "cancelled" } });
    expect(reset).toContain("Try again");
    expect(reset).toContain("perm-allow");
    expect(reset).not.toContain("Cancel");
    // Another AI was picked: it gets the chat.
    const other = html("codex", {}, { wait: { cli: "claude", resets_at: at } });
    expect(other).toContain("Claude usage limit reached");
    expect(other).toContain("Continue with Codex");
    expect(html("claude", { claude: { at: 0 } }, { hidden: true })).toBe("");
  });

  it("the AI with the most left comes first, with how much (T-415.2)", () => {
    const limits: AiLimits = { codex: { use: { at: now, used: 0.38 } }, agy: { use: { at: now, used: 0.1 } } };
    const out = html("claude", { claude: { at: 0 } }, { limits });
    expect(out).toContain("Switch to Codex · 62% left");
    expect(out.indexOf("Switch to Antigravity · 90% left")).toBeLessThan(out.indexOf("Switch to Codex"));
    expect(html("claude", {}, { limits, wait: { cli: "claude" } })).toContain("Continue with Codex · 62% left");
  });

  it("says a switch is running or was refused", () => {
    const accounts = [{ id: "w", label: "Work", active: false }];
    const running = html("codex", { codex: { at: 0 } }, { accounts, switching: true });
    expect(running).toContain("Switching account…");
    expect(/<button[^>]*>Use Work/.exec(running)?.[0]).toContain("disabled");
    expect(html("codex", { codex: { at: 0 } }, { accounts, error: "1 chat(s) are using codex" })).toContain("1 chat(s) are using codex");
  });
});
