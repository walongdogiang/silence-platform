import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { LangContext, translator } from "../../i18n";
import type { CliAccounts } from "../../types";
import { AccountsView, loginFailedText } from "./AccountsSection";

const noop = () => {};
const html = (state: Partial<CliAccounts>, available = true) =>
  renderToStaticMarkup(
    <LangContext.Provider value="en">
      <AccountsView
        available={available}
        state={{ cli: "codex", supported: true, accounts: [], busy: 0, ...state }}
        working={false}
        onUse={noop}
        onRename={noop}
        onRemove={noop}
        onAdd={noop}
        onCancelAdd={noop}
        onCopy={noop}
      />
    </LangContext.Provider>,
  );
const useButton = (out: string, label: string) => new RegExp(`<button[^>]*aria-label="Use ${label}"[^>]*>`).exec(out)?.[0];
const A = { id: "a", label: "Work", email: "a@example.invalid", active: true };
const B = { id: "b", label: "Home", email: "b@example.invalid", active: false };

describe("AccountsView (T-227.2)", () => {
  it("lists accounts, marks the one in use, offers Use on the others", () => {
    const out = html({ accounts: [A, B] });
    expect(out).toContain("a@example.invalid");
    expect(out).toContain("In use");
    expect(useButton(out, "Work")).toBeUndefined();
    expect(useButton(out, "Home")).not.toContain("disabled");
    expect(out).toContain("Codex in a terminal or VS Code uses the same login");
  });

  it("locks Use while chats run on the CLI, and says why", () => {
    const out = html({ accounts: [A, B], busy: 2 });
    expect(useButton(out, "Home")).toContain("disabled");
    expect(out).toContain("Chats using Codex now: 2.");
  });

  it("locks a saved login that cannot be opened", () => {
    const out = html({ accounts: [A, { ...B, broken: true }] });
    expect(useButton(out, "Home")).toContain("disabled");
    expect(out).toContain("Add this account again");
  });

  it("shows a login Studio has not saved yet", () => {
    const out = html({ unsaved: { email: "c@example.invalid" } });
    expect(out).toContain("c@example.invalid");
    expect(out).toContain("Not saved in Studio yet");
    expect(out).not.toContain("No saved Codex accounts");
  });

  it("while signing in: the link, Copy link and Cancel instead of Add account", () => {
    const out = html({ login: { login_id: "l", url: "https://auth.example.invalid/x" } });
    expect(out).toContain("https://auth.example.invalid/x");
    expect(out).toContain("Copy link");
    expect(out).toContain("private window");
    expect(out).toContain("Cancel");
    expect(out).not.toContain("Add account");
    expect(html({ login: { login_id: "l" } })).toContain("Waiting for the sign-in link");
  });

  it("a CLI that cannot switch, or no secure storage: a reason and no buttons", () => {
    const no = html({ cli: "claude", supported: false, reason: "not supported yet" });
    expect(no).toContain("Switching Claude accounts is not available: not supported yet.");
    expect(no).not.toContain("<button");
    const off = html({ accounts: [A] }, false);
    expect(off).toContain("Saved accounts are off");
    expect(off).not.toContain("<button");
  });

  it("agy: the terminal's sign-in is a row of its own, and Use goes back to it", () => {
    const on = html({ cli: "agy", shared: { active: true }, accounts: [{ ...B }] });
    expect(on).toContain("Same sign-in as Antigravity in the terminal");
    expect(useButton(on, "Same sign-in as Antigravity in the terminal")).toBeUndefined();
    expect(on).toContain("Switching here changes Studio only");
    expect(on).not.toContain("uses the same login. Close it");
    const off = html({ cli: "agy", shared: { active: false }, accounts: [{ ...B, active: true }] });
    expect(useButton(off, "Same sign-in as Antigravity in the terminal")).not.toContain("disabled");
    expect(useButton(html({ cli: "agy", shared: { active: false }, busy: 1 }), "Same sign-in as Antigravity in the terminal")).toContain("disabled");
  });

  it("Claude: says what is shared, that history goes along, and that removing deletes the sign-in (T-227.3)", () => {
    const out = html({ cli: "claude", shared: { active: false, email: "t@example.invalid" }, accounts: [{ ...B, active: true }] });
    expect(useButton(out, "Same sign-in as Claude in the terminal")).not.toContain("disabled");
    expect(out).toContain("its history is sent with that account");
    expect(out).toContain("connectors");
    expect(out).not.toContain("Antigravity");
    expect(html({ cli: "claude", shared: { active: true, signedOut: true } })).toContain("claude auth login");
    expect(loginFailedText("same_account", "Claude", translator("en"))).toContain("already uses in the terminal");
  });

  it("agy: names the account the terminal is signed in to", () => {
    expect(html({ cli: "agy", shared: { active: true, email: "t@example.invalid" } })).toContain("Now: t@example.invalid");
    expect(html({ cli: "agy", shared: { active: true, signedOut: true } })).toContain("Antigravity is not signed in in the terminal");
    expect(html({ cli: "agy", shared: { active: true } })).toContain("whichever account Antigravity is signed in to");
  });

  it("rename sits right after the name", () => {
    const out = html({ accounts: [A, B] });
    expect(out).toMatch(/Home<button[^>]*aria-label="Rename Home"/);
    expect(out.indexOf("Rename Work")).toBeLessThan(out.indexOf("In use"));
  });

  it("each way a sign-in ends has its own text", () => {
    const t = translator("en");
    const texts = ["cancelled", "timeout", "not_found", "failed"].map((r) => loginFailedText(r, "Codex", t));
    expect(new Set(texts).size).toBe(4);
    expect(loginFailedText("anything else", "Codex", t)).toBe(texts[3]);
    expect(loginFailedText("failed", "Antigravity", t, "Error: access denied")).toContain("Antigravity said: Error: access denied");
  });
});
