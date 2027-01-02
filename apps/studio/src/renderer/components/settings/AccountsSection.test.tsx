import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { LangContext, translator } from "../../i18n";
import type { CliAccounts } from "../../types";
import { addedText, blockedText, failedText, loginAfter, type SignInBlocked, signInInSettings } from "../SignInSteps";
import { AccountsPage, AccountsView, LockedAccounts } from "./AccountsSection";

const noop = () => {};
const html = (state: Partial<CliAccounts>) =>
  renderToStaticMarkup(
    <LangContext.Provider value="en">
      <AccountsView
        state={{ cli: "codex", supported: true, accounts: [], busy: 0, ...state }}
        working={false}
        onUse={noop}
        onRename={noop}
        onRemove={noop}
        onAdd={noop}
        onCancelAdd={noop}
        onCopy={noop}
        onVerify={noop}
        onContinue={noop}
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
    expect(out).toContain("In use");
    expect(out).not.toContain("No Codex account yet");
    expect(html({})).toContain("No Codex account yet");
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

  it("a CLI that cannot switch: a reason and no buttons", () => {
    const no = html({ cli: "claude", supported: false, reason: "not supported yet" });
    expect(no).toContain("Switching Claude accounts is not available: not supported yet.");
    expect(no).not.toContain("<button");
  });

  it("the terminal's sign-in is an account like the others, named by its email (T-378)", () => {
    for (const cli of ["claude", "agy"] as const) {
      const on = html({ cli, shared: { active: true, email: "t@example.invalid" }, accounts: [B] });
      expect(on).toContain("t@example.invalid");
      expect(on.match(/In use/g)).toHaveLength(1);
      expect(on).not.toMatch(/terminal|sign-in/i);
      expect(useButton(on, "t@example.invalid")).toBeUndefined();
      const off = html({ cli, shared: { active: false, email: "t@example.invalid" }, accounts: [{ ...B, active: true }] });
      expect(useButton(off, "t@example.invalid")).not.toContain("disabled");
      expect(off.match(/In use/g)).toHaveLength(1);
      expect(useButton(html({ cli, shared: { active: false, email: "t@example.invalid" }, busy: 1 }), "t@example.invalid")).toContain("disabled");
    }
  });

  it("signed out in the terminal: says how to sign in while Studio runs on it, else no row", () => {
    const out = html({ cli: "claude", shared: { active: true, signedOut: true } });
    expect(out).toContain("Not signed in");
    expect(out).toContain("claude auth login");
    expect(out).not.toContain("In use");
    expect(html({ cli: "agy", shared: { active: true, signedOut: true } })).toContain("agy login");
    expect(html({ cli: "codex", shared: { active: true, signedOut: true } })).toContain("codex login");
    const away = html({ cli: "claude", shared: { active: false, signedOut: true }, accounts: [{ ...B, active: true }] });
    expect(away).not.toContain("Not signed in");
    expect(away.match(/In use/g)).toHaveLength(1);
  });

  it("tells two rows of one email apart, and names a sign-in whose email is not known", () => {
    const twice = html({ cli: "claude", shared: { active: false, email: "B@example.invalid" }, accounts: [{ ...B, active: true }] });
    expect(twice).toContain("Signed in in the terminal");
    expect(twice).toContain('aria-label="Use B@example.invalid (Signed in in the terminal)"');
    expect(html({ cli: "agy", shared: { active: true } })).toContain("Terminal account");
  });

  it("Claude: what changes with another account is told while adding it (T-227.3)", () => {
    const adding = html({ cli: "claude", shared: { active: true, email: "t@example.invalid" }, login: { login_id: "l" } });
    expect(adding).toContain("their history is sent with it");
    expect(adding).toContain("MCP servers");
    const codex = html({ login: { login_id: "l" } });
    expect(codex).toContain("their history is sent with it");
    expect(codex).toContain("keeps its own account");
    expect(codex).not.toContain("MCP servers");
    expect(html({ cli: "agy", login: { login_id: "l" } })).not.toContain("their history");
  });

  it("a locked store: what starting over costs is told before it is done (T-437.1)", () => {
    const at = (asked: boolean) => renderToStaticMarkup(<LangContext.Provider value="en"><LockedAccounts working={false} asked={asked} error="no luck" onReset={noop} /></LangContext.Provider>);
    expect(at(false)).toContain("Start over");
    expect(at(false)).toContain("no luck");
    expect(at(false)).not.toContain("sign in again");
    for (const x of ["sign in again to every account", "MCP servers", "old key file is kept", "Cancel"]) expect(at(true)).toContain(x);
  });

  it("says so when no account is in use", () => {
    expect(html({ accounts: [B] })).toContain("No account in use");
    expect(html({ accounts: [A, B] })).not.toContain("No account in use");
    expect(html({ accounts: [B], unsaved: {} })).not.toContain("No account in use");
    expect(html({ cli: "agy", shared: { active: false }, accounts: [B] })).toContain("No account in use");
    expect(html({ cli: "agy", shared: { active: true }, accounts: [B] })).not.toContain("No account in use");
  });

  it("an account to verify says so on the row in use only (T-417)", () => {
    const own = html({ cli: "agy", shared: { active: true, email: "t@x.invalid" }, accounts: [B], needsVerify: true });
    expect(own.match(/Needs verification/g)).toHaveLength(1);
    expect(own.indexOf("Needs verification")).toBeLessThan(own.indexOf("Home"));
    expect(own).toContain("open the link it shows");
    const saved = html({ cli: "agy", shared: { active: false, email: "t@x.invalid" }, accounts: [A], needsVerify: true });
    expect(saved).toContain("choose Add account, sign in with it again");
    expect(saved).not.toContain("terminal,");
    expect(html({ cli: "agy", shared: { active: true, email: "t@x.invalid" } })).not.toContain("Needs verification");
  });

  it("signing in to an account to verify: each step has its text and one main button (T-421)", () => {
    const step = (login: object) => html({ cli: "agy", login: { login_id: "l", ...login } });
    const main = (out: string) => [...out.matchAll(/<button[^>]*class="btn-strong"[^>]*>(.*?)<\/button>/g)].map((m) => m[1]!.replace(/<svg.*?<\/svg>/g, "").trim());
    const ask = step({ verify: { link: true, opened: false } });
    expect(ask).toContain("Needs verification");
    expect(ask).toContain("Google wants to verify this account before you can use it");
    expect(main(ask)).toEqual(["Verify"]);
    const opened = step({ verify: { link: true, opened: true } });
    expect(opened).toContain("Finished verifying?");
    expect(opened).toContain("Open page again");
    expect(main(opened)).toEqual(["Continue"]);
    const tooOld = step({ verify: { link: false, opened: true } });
    expect(tooOld).toContain("can no longer be opened");
    expect(tooOld).not.toContain("Open page again");
    expect(main(tooOld)).toEqual(["Continue"]);
    const saved = step({ verify: { link: true, opened: true, saved: true } });
    expect(saved).toContain("5ilence asks Antigravity again, no need to sign in once more");
    expect(main(saved)).toEqual(["Continue"]);
    expect(step({ verify: { link: false, opened: true, saved: true } })).toContain("Choose Continue to check again");
    expect(step({ expect: "a@x.invalid" })).toContain("Sign in with a@x.invalid in your browser");
    // Verified, and Google refuses all the same: not as if it were the first time (T-425).
    for (const [more, how] of [[{}, "sign in once more"], [{ saved: true }, "5ilence asks Antigravity again"]] as const) {
      const still = step({ verify: { link: true, opened: false, still: true, ...more } });
      expect(still).toContain("Google still does not let you use this account");
      expect(still).toContain(how);
      expect(still).not.toContain("Google wants to verify");
      expect(still).toContain("Open page again");
      expect(main(still)).toEqual(["Continue"]);
      const noPage = step({ verify: { link: false, opened: false, still: true, ...more } });
      expect(noPage).toContain("Google still does not let you use this account");
      expect(noPage).not.toContain("Open page again");
      expect(main(noPage)).toEqual(["Continue"]);
    }
    const checking = step({ checking: true });
    expect(checking).toContain("Checking if Antigravity answers");
    expect(checking).not.toContain("Cancel");
  });

  it("follows the events of a sign-in, and says how it ended", () => {
    const at = { cli: "agy", login_id: "l" } as const;
    const was = { login_id: "l", expect: "a@x.invalid", url: "https://x.invalid" };
    expect(loginAfter(was, { ...at, status: "verify", link: true, opened: false })).toEqual({ login_id: "l", expect: "a@x.invalid", verify: { link: true, opened: false } });
    expect(loginAfter(was, { ...at, status: "verify", link: true, opened: true, saved: true })?.verify).toEqual({ link: true, opened: true, saved: true });
    expect(loginAfter(was, { ...at, status: "verify", link: true, opened: false, still: true })?.verify).toEqual({ link: true, opened: false, still: true });
    expect(loginAfter({ login_id: "l" }, { ...at, status: "url", url: "https://x.invalid" })).toEqual({ login_id: "l", url: "https://x.invalid" });
    expect(loginAfter(was, { ...at, status: "checking", account: A })).toEqual({ login_id: "l", expect: "a@x.invalid", checking: true });
    expect(loginAfter(was, { ...at, status: "done", account: A })).toBeUndefined();
    const t = translator("en");
    expect(addedText(A, undefined, "Codex", t)).toBe("Work is saved.");
    expect(addedText(A, { state: "ok" }, "Antigravity", t)).toContain("You can chat now");
    expect(addedText(B, { state: "ok" }, "Antigravity", t)).toContain("choose Use");
    expect(addedText(B, { state: "refused", why: "quota" }, "Antigravity", t)).toBe("Home is saved. Antigravity did not answer: this account is out of quota for now.");
    expect(failedText("other_account", "Antigravity", t, "a@x.invalid")).toContain("choose a@x.invalid");
  });

  it("Verify in a chat while another sign-in is open: Settings says it is not that one (T-421)", async () => {
    const t = translator("en");
    let open: object | undefined;
    vi.stubGlobal("window", { silence: { rpc: async (m: string) => {
      if (m === "accounts.list") return { available: true, clis: [{ cli: "agy", login: open }] };
      throw new Error("a login for agy is already open");
    } } });
    const ask = async () => {
      const shown: Array<SignInBlocked | undefined> = [];
      await signInInSettings("agy", "A@x.invalid", (b) => shown.push(b));
      expect(shown).toHaveLength(1);
      return shown[0];
    };
    try {
      open = { login_id: "b" };
      const other = await ask();
      expect(blockedText(other, { login_id: "b" }, t)).toContain("not the one to verify A@x.invalid");
      expect(blockedText(other, { login_id: "later" }, t)).toBe("");
      expect(blockedText(other, undefined, t)).toBe("");
      open = { login_id: "a", expect: "a@x.invalid" };
      expect(await ask(), "it is that one").toBeUndefined();
      const shown: unknown[] = [];
      await signInInSettings("agy", undefined, (b) => shown.push(b));
      expect(shown, "any account will do").toEqual([undefined]);
      open = undefined;
      expect(blockedText(await ask(), undefined, t)).toContain("already open");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("no account can be removed while a sign-in of its AI is open (T-422)", () => {
    const remove = (out: string) => /<button[^>]*aria-label="Remove Work from Studio"[^>]*>/.exec(out)![0];
    expect(remove(html({ accounts: [A] }))).not.toContain("disabled");
    const open = remove(html({ accounts: [A], login: { login_id: "l", verify: { link: true, opened: false } } }));
    expect(open).toContain("disabled");
    expect(open).toContain("Finish or cancel the sign-in first");
  });

  it("rename sits right after the name", () => {
    const out = html({ accounts: [A, B] });
    expect(out).toMatch(/Home<button[^>]*aria-label="Rename Home"/);
    expect(out.indexOf("Rename Work")).toBeLessThan(out.indexOf("In use"));
  });

  it("each way a sign-in ends has its own text", () => {
    const t = translator("en");
    const texts = ["cancelled", "timeout", "not_found", "failed"].map((r) => failedText(r, "Codex", t));
    expect(new Set(texts).size).toBe(4);
    expect(failedText("anything else", "Codex", t)).toBe(texts[3]);
    expect(failedText("failed", "Antigravity", t, "Error: access denied")).toContain("Antigravity said: Error: access denied");
  });
});

describe("AccountsPage (T-378)", () => {
  const cli = (id: CliAccounts["cli"], more: Partial<CliAccounts> = {}): CliAccounts => ({ cli: id, supported: true, accounts: [], busy: 0, ...more });
  const page = (more: Partial<Parameters<typeof AccountsPage>[0]> = {}) =>
    renderToStaticMarkup(
      <LangContext.Provider value="en">
        <AccountsPage
          list={{ available: true, clis: [cli("codex", { accounts: [A] }), cli("agy", { shared: { active: false, email: "g@example.invalid" }, accounts: [A] }), cli("claude", { shared: { active: false, email: "c@example.invalid" }, accounts: [A] })] }}
          working={false}
          switchingTo={null}
          copied={null}
          notices={{}}
          onSwitched={noop}
          onCopy={noop}
          act={noop}
          onReset={noop}
          {...more}
        />
      </LangContext.Provider>,
    );
  /** The part of the page of each AI. */
  const parts = (out: string) => Object.fromEntries(out.split("<section").slice(1).map((s) => [/<h3[^>]*>([^<]+)/.exec(s)![1]!, s]));

  it("shows every AI, each with one account in use", () => {
    const p = parts(page());
    expect(Object.keys(p)).toEqual(["Claude", "Codex", "Antigravity"]);
    for (const s of Object.values(p)) expect(s.match(/In use/g)).toHaveLength(1);
  });

  it("keeps a switch and a result with their own AI, though both have the id \"shared\"", () => {
    const p = parts(page({ switchingTo: { cli: "claude", id: "shared" }, notices: { claude: { text: "It broke", bad: true } } }));
    expect(p.Claude).toContain("Switching…");
    expect(p.Claude).toContain("It broke");
    expect(p.Antigravity).not.toContain("Switching…");
    expect(p.Antigravity).not.toContain("It broke");
  });

  it("no key for the store: one reason for the page, and only the way to start over", () => {
    const out = page({ list: { available: false, clis: [cli("claude"), cli("codex"), cli("agy")] } });
    expect(out.match(/Saved accounts are locked/g)).toHaveLength(1);
    expect(out.match(/<button/g)).toHaveLength(1);
    expect(out).toContain("Start over");
  });
});
