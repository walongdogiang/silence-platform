import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { LangContext, translate } from "../../i18n";
import type { SandboxSetupEnd, SandboxSetupNow } from "../../types";
import { SandboxFix, SandboxProgress, setupFailed } from "./SandboxSetup";
import type { SandboxState } from "./useSandbox";

const state = (over: Partial<SandboxState> = {}): SandboxState => ({ now: null, last: null, program: "C:\\sbx.exe", refused: "", asking: false, install: async () => {}, signIn: async () => {}, cancel: () => {}, ...over });
const html = (el: React.ReactNode) => renderToStaticMarkup(<LangContext.Provider value="en">{el}</LangContext.Provider>);
const fix = (f: "install" | "finish" | "repair" | "sign_in" | undefined, over: Partial<SandboxState> = {}) => html(<SandboxFix problem={f ? { fix: f } : {}} cli="codex" sandbox={state(over)} confirm={async () => true} />);
const end = (over: Partial<SandboxSetupEnd>): SandboxSetupEnd => ({ kind: "sign_in", cli: "codex", ok: false, at: "2026-12-27T00:00:00Z", ...over });

describe("what the user can do about the sandbox (T-286)", () => {
  it("has a button for each thing the core can do, by the name of the AI, and none without one", () => {
    expect(fix(undefined)).toBe("");
    expect(fix("install")).toContain("Install sandbox…");
    expect(fix("finish")).toContain("Finish installing…");
    expect(fix("repair")).toContain("Repair sandbox…");
    expect(fix("sign_in")).toContain("Sign in to Codex…");
    expect(fix("sign_in", { asking: true })).toContain("disabled");
  });

  it("says why the last try did not work, only next to the button for it", () => {
    const t = (key: Parameters<typeof translate>[1], vars?: Record<string, string | number>) => translate("en", key, vars);
    expect(setupFailed(end({ reason: "timeout" }), "sign_in", "codex", t)).toContain("Nobody signed in");
    expect(setupFailed(end({ reason: "failed", detail: "Sign-in failed: access_denied" }), "sign_in", "codex", t)).toBe("The sign-in to Codex did not work. It said: Sign-in failed: access_denied");
    expect(setupFailed(end({ reason: "timeout" }), "sign_in", "claude", t), "another AI").toBe("");
    expect(setupFailed(end({ reason: "timeout" }), "install", "codex", t), "another thing").toBe("");
    expect(setupFailed(end({ reason: "cancelled" }), "sign_in", "codex", t), "the user knows").toBe("");
    expect(setupFailed(end({ ok: true }), "sign_in", "codex", t)).toBe("");
    const install = (reason: SandboxSetupEnd["reason"], detail?: string) => setupFailed({ kind: "install", ok: false, at: "", ...(reason ? { reason } : {}), ...(detail ? { detail } : {}) }, "finish", "codex", t);
    expect(install("refused")).toContain("choose Yes in the Windows prompt");
    expect(install("interrupted")).toContain("goes on where it stopped");
    expect(install("other_account", "long words")).not.toContain("long words");
    expect(install("failed", "could not close 2 place(s)")).toContain("It said: could not close 2 place(s)");
    expect(fix("sign_in", { refused: "another away job is running" })).toContain("That did not start: another away job is running");
  });

  it("shows how far an installation is, and that it cannot be cancelled", () => {
    const now = (over: Partial<SandboxSetupNow> = {}) => html(<SandboxProgress now={{ kind: "install", started_at: new Date(Date.now() - 65_000).toISOString(), ...over }} sandbox={state()} />);
    expect(now()).toContain("Waiting for your answer to Windows");
    const drives = now({ step: "drives", place: "D:\\", seen: 120_000 });
    for (const x of ["closing your drives", "D:\\: 120,000 files so far", "1m", "close 5ilence"]) expect(drives).toContain(x);
    expect(drives).not.toContain("<button");
    expect(now({ step: "a new one" })).toContain("Installing the sandbox");
  });

  it("offers the page of a sign-in once there is one, and always a way out", () => {
    const now = (url?: string) => html(<SandboxProgress now={{ kind: "sign_in", cli: "agy", started_at: new Date().toISOString(), ...(url ? { url } : {}) }} sandbox={state()} />);
    expect(now()).toContain("Starting the sign-in to Antigravity");
    expect(now().match(/<button/g)).toHaveLength(1);
    const open = now("https://accounts.google.com/o/oauth2/auth?state=SECRET-STATE");
    for (const x of ["Sign in to Antigravity in your browser", "Cancel", "Copy link", "Open the page"]) expect(open).toContain(x);
    expect(open, "the link is no text on the screen").not.toContain("SECRET-STATE");
  });
});
