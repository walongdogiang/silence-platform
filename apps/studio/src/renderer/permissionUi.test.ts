import { describe, expect, it } from "vitest";
import type { Perm } from "./models";
import {
  withExpiredNotes,
  answerExpired,
  expiredPermText,
  alwaysAllowText,
  blockedStep,
  permKeyAction,
  permMarks,
  permLayout,
  permTarget,
  scopeHint,
  effectivePermMode,
  hostsText,
  normalizePermMode,
  PERM_MODES,
  permEscalation,
  permHosts,
  permModeAvailable,
  rememberPattern,
  ruleSaveFailedText,
  scopeLabels,
  tierBadge,
} from "./permissionUi";
import { translator } from "./i18n";

const enT = translator("en");
const en = translator("en");

const shell = (pattern?: string): Perm => ({
  session_id: "s",
  request_id: "r",
  name: "shell",
  input: { command: "npm install zod" },
  reason: "Cài package",
  risk: { tier: "ask", reasons: [{ code: "PKG_INSTALL", title: "Cài package", detail: "…" }], pattern },
});

describe("permission card helpers", () => {
  it("badges follow the tier", () => {
    expect(tierBadge("ask", enT)).toEqual({ label: "Needs approval", cls: "ask" });
    expect(tierBadge("block", enT).cls).toBe("block");
    expect(tierBadge(undefined, enT).cls).toBe("ask");
  });

  it("offers session/workspace scopes only when the Engine sends a pattern", () => {
    const l = scopeLabels(shell("npm install *"), enT);
            expect(scopeLabels(shell("npm install *"), en)?.session).toBe('Allow "npm install *" for this session');
    expect(scopeLabels(shell(undefined), enT)).toBeNull();
    expect(scopeLabels(null, enT)).toBeNull();
    expect(rememberPattern(shell("npm install *"))).toBe("npm install *");
  });

  it("edit patterns are shown without shell quotes", () => {
    const p: Perm = { ...shell("src/**"), name: "edit" };
    expect(scopeLabels(p, enT)?.session).toBe("Allow src/** for this session");
  });

  it("restores the four modes and maps legacy values (old read-only ask = Auto + Ask work mode)", () => {
    for (const m of ["auto", "manual", "accept_edits", "bypass"]) expect(normalizePermMode(m)).toBe(m);
    expect(normalizePermMode("ask")).toBe("auto");
    expect(PERM_MODES.map((m) => m.id)).toEqual(["auto", "manual", "accept_edits", "bypass"]);
    expect(normalizePermMode("balanced")).toBe("auto");
    expect(normalizePermMode("autonomous")).toBe("auto");
    expect(normalizePermMode("allowlist")).toBe("manual");
    expect(normalizePermMode("yolo")).toBe("auto");
    expect(normalizePermMode(null)).toBe("auto");
  });

  it("Bypass needs the core and the Settings switch; otherwise Auto runs", () => {
    expect(permModeAvailable("manual", false, false)).toBe(true);
    expect(permModeAvailable("bypass", true, false)).toBe(false);
    expect(permModeAvailable("bypass", true, true)).toBe(true);
    expect(permModeAvailable("bypass", false, true)).toBe(false);
    expect(effectivePermMode("bypass", true, false)).toBe("auto");
    expect(effectivePermMode("accept_edits", false, false)).toBe("accept_edits");
  });

  it("one line (C) only for a short low-risk command with a rule", () => {
    const base: Perm = { session_id: "s", request_id: "r", name: "Bash", reason: "", input: { command: "npm install zod" }, risk: { tier: "ask", reasons: [], level: "caution", codes: ["PKG_INSTALL"], allow_rule: "Bash(npm install:*)" } };
    const r = base.risk!;
    expect(permLayout(base)).toBe("compact");
    expect(permLayout({ ...base, risk: { ...r, level: "danger" } })).toBe("full");
    expect(permLayout({ ...base, risk: { ...r, allow_rule: undefined } })).toBe("full");
    expect(permLayout({ ...base, risk: { ...r, codes: ["PKG_INSTALL", "NET_ACCESS"] } })).toBe("full");
    expect(permLayout({ ...base, risk: { ...r, hosts: ["x.dev"] } })).toBe("full");
    expect(permLayout({ ...base, risk: { ...r, countdown_s: 30 } })).toBe("full");
    expect(permLayout({ ...base, input: { command: "a\nb" } })).toBe("full");
    expect(permLayout({ ...base, input: { command: "x".repeat(81) } })).toBe("full");
    expect(permLayout({ ...base, preview: { path: "a.py", before: "", after: "x" } })).toBe("full");
    expect(permLayout({ ...base, input: { path: "a" } })).toBe("full");
    expect(permLayout({ ...base, risk: { tier: "ask", reasons: [] } })).toBe("full"); // Rust Engine card
  });

  it("marks only what the core / Engine flagged, found verbatim and in order", () => {
    const cmd = "npm test && rm -rf ../cache && npm test";
    const marks = permMarks(cmd, {
      tier: "ask",
      reasons: [],
      segments: [
        { text: "npm test", level: "safe", codes: [] },
        { text: "rm -rf ../cache", level: "caution", codes: ["FS_DELETE"] },
        { text: "npm test", level: "danger", codes: ["X"] }, // second occurrence, after the previous match
        { text: "not in the command", level: "danger", codes: ["Y"] },
      ],
    });
    expect(marks).toEqual([
      { start: 12, end: 27, level: "caution", codes: ["FS_DELETE"] },
      { start: 31, end: 39, level: "danger", codes: ["X"] },
    ]);
    // A single segment covering the whole command marks nothing (the level badge already says it).
    expect(permMarks("git push --force", { tier: "ask", reasons: [], segments: [{ text: "git push --force", level: "danger", codes: [] }] })).toEqual([]);
    expect(permMarks("curl https://api.x.dev/v1", { tier: "ask", reasons: [], hosts: ["api.x.dev", "missing.io"] })).toEqual([{ start: 13, end: 22, level: "net", codes: [] }]);
    expect(permMarks("a b", undefined)).toEqual([]);
    // hard_block counts as red; overlapping marks keep the earlier one.
    expect(
      permMarks("x; rm -rf /", { tier: "ask", reasons: [], segments: [{ text: "x", level: "safe", codes: [] }, { text: "rm -rf /", level: "hard_block", codes: ["DISK"] }], hosts: ["rf"] }),
    ).toEqual([{ start: 3, end: 11, level: "danger", codes: ["DISK"] }]);
  });

  it("scope hint: a repo verify command is approved as that command, not saved as a rule", () => {
    const en = translator("en");
    expect(scopeHint({ source: "agent", allow_rule: "Bash(npm test:*)" }, en)).toBe("Saves the rule Bash(npm test:*) in .claude/settings.local.json, so Claude in a terminal uses it too");
    expect(scopeHint({ source: "verify", allow_rule: "python -m compileall -q ." }, en)).toBe("Approves exactly this command for this repo's checks; no permission rule is saved");
    expect(scopeHint({ source: "verify", allow_rule: "x" }, translator("en"))).not.toContain("settings.local.json");
  });

  it("rule_save_failed line says which answer ran once and why, from the reason code (T-206)", () => {
    const en = translator("en");
    expect(ruleSaveFailedText({ behavior: "allow", reason: "invalid_json" }, en)).toBe("Could not save \"Always allow\": .claude/settings.local.json is not valid JSON. This step ran once; fix the file to save rules.");
    expect(ruleSaveFailedText({ behavior: "deny", reason: "write_failed", code: "EPERM" }, en)).toBe("Could not save \"Always deny\": .claude/settings.local.json could not be written (EPERM). This step was declined once; fix the file to save rules.");
    expect(ruleSaveFailedText({ behavior: "allow", reason: "write_failed" }, en)).toContain("could not be written. This step ran once");
    expect(ruleSaveFailedText(undefined, en)).toContain("Always allow");
  });

  it("names the target for the receipt line", () => {
    const p: Perm = { session_id: "s", request_id: "r", name: "Bash", reason: "", input: { command: "  npm   test\nsecond" } };
    expect(permTarget(p)).toBe("npm test");
    expect(permTarget({ ...p, input: {}, preview: { path: "src/a.py", before: "", after: "" } })).toBe("src/a.py");
    expect(permTarget({ ...p, name: "mcp__db__query", input: { sql: "x" } })).toBe("mcp__db__query");
    expect(permTarget({ ...p, input: { command: "x".repeat(100) } })).toHaveLength(72);
  });

  it("keys: Enter allows (not red, not on a button, never while typing), 1/2 pick a scope, Esc denies", () => {
    const o = { level: "caution" as const, hasRule: true, inText: false, onButton: false, busy: false };
    expect(permKeyAction("Enter", o)).toBe("allow_once");
    expect(permKeyAction("Enter", { ...o, level: "danger" })).toBeNull();
    expect(permKeyAction("Enter", { ...o, level: "hard_block" })).toBeNull();
    expect(permKeyAction("Enter", { ...o, onButton: true })).toBeNull();
    expect(permKeyAction("Enter", { ...o, inText: true })).toBeNull();
    expect(permKeyAction("Escape", { ...o, inText: true })).toBeNull();
    expect(permKeyAction("Enter", { ...o, busy: true })).toBeNull();
    expect(permKeyAction("Enter", { ...o, mods: true })).toBeNull();
    expect(permKeyAction("1", o)).toBe("allow_once");
    expect(permKeyAction("2", o)).toBe("allow_always");
    expect(permKeyAction("2", { ...o, hasRule: false })).toBeNull();
    expect(permKeyAction("Escape", { ...o, level: "danger" })).toBe("deny");
  });

  it("says the Always allow rule in plain words", () => {
    const enT = translator("en");
    const en = translator("en");
    expect(alwaysAllowText("Edit(**)", enT)).toBe("Always allow edits in this project");
    expect(alwaysAllowText("Edit(src/app/**)", en)).toBe("Always allow edits in src/app/");
    expect(alwaysAllowText("Read(**)", en)).toBe("Always allow reading this project");
    expect(alwaysAllowText("Bash(npm install:*)", enT)).toBe("Always allow npm install …");
    expect(alwaysAllowText("Bash(git status)", en)).toBe("Always allow git status");
    expect(alwaysAllowText("WebFetch(domain:example.com)", enT)).toBe("Always allow example.com");
    expect(alwaysAllowText("mcp__db__query", en)).toBe("Always allow query (db)");
    expect(alwaysAllowText("mcp__db", en)).toBe("Always allow MCP db");
    expect(alwaysAllowText("npm run lint", en)).toBe("Always allow npm run lint");
  });

  it("a host card offers host scopes, not a command pattern", () => {
    const p: Perm = {
      ...shell(undefined),
      risk: { tier: "ask", reasons: [], hosts: ["api.github.com", "x.io", "y.io"] },
    };
    expect(permHosts(p)).toEqual(["api.github.com", "x.io", "y.io"]);
    expect(hostsText(["a.io"])).toBe("a.io");
    expect(hostsText(["a.io", "b.io", "c.io", "d.io"])).toBe("a.io, b.io +2");
    expect(scopeLabels(p, enT)?.session).toBe("Allow api.github.com, x.io +1 for this session");
    expect(scopeLabels(p, en)?.workspace).toBe("Always allow api.github.com, x.io +1 in this workspace");
    expect(permHosts(null)).toEqual([]);
  });

  it("recognises an escalation card and offers no scopes", () => {
    const p: Perm = {
      ...shell(undefined),
      name: "escalation",
      risk: { tier: "block", reasons: [], escalation: { count: 3, stop_only: true, blocked: ["Tải về rồi chạy ngay"] } },
    };
    expect(permEscalation(p)?.stop_only).toBe(true);
    expect(scopeLabels(p, enT)).toBeNull();
    expect(permEscalation(shell("npm install *"))).toBeNull();
  });


  it("builds a Blocked step from the policy.blocked trace", () => {
    expect(blockedStep({ code: "NET_DOWNLOAD_EXEC", title: "Tải về rồi chạy ngay" })).toEqual({
      verb: "Blocked",
      detail: "Tải về rồi chạy ngay",
    });
    expect(blockedStep({ code: "X" })?.detail).toBe("X");
    expect(blockedStep({})).toBeNull();
    expect(blockedStep(null)).toBeNull();
  });
});

describe("expired approval cards (T-107)", () => {
  const perm: Perm = { session_id: "s", request_id: "r", name: "Bash", input: { command: "npm install lodash\nmore" }, reason: "" };
  it("only an explicit { ok: false } from the core means the card had expired", () => {
    expect(answerExpired({ ok: false })).toBe(true);
    expect(answerExpired({ ok: true })).toBe(false);
    expect(answerExpired(undefined)).toBe(false);
    expect(answerExpired(null)).toBe(false);
  });
  it("says why the card expired and names what did not run", () => {
    expect(expiredPermText(perm, "crash", en)).toBe("Approval expired: the AI stopped before you answered. Not run: npm install lodash");
    expect(expiredPermText(perm, "ended", en)).toContain("the turn ended before you answered");
    expect(expiredPermText(perm, "late", en)).toContain("Too late");
  });
});

describe("withExpiredNotes (T-107)", () => {
  it("puts the note on the turn's error card, which stays visible", () => {
    const lines = [{ kind: "user" as const, text: "go" }, { kind: "error" as const, message: "exited" }, { kind: "sys" as const, text: "meta" }];
    expect(withExpiredNotes(lines, ["Approval expired"])[1]).toEqual({ kind: "error", message: "exited", note: "Approval expired" });
  });
  it("without an error in this turn, adds log lines (an older turn's error is left alone)", () => {
    const lines = [{ kind: "error" as const, message: "old" }, { kind: "user" as const, text: "go" }];
    expect(withExpiredNotes(lines, ["Approval expired"])).toEqual([...lines, { kind: "sys", text: "Approval expired" }]);
    expect(withExpiredNotes(lines, [])).toBe(lines);
  });
});
