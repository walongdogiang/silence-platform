import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { parse as parseYaml } from "yaml";
import { LangContext, riskText, riskTextCodes } from "../i18n";
import type { Perm } from "../models";
import type { PermissionRisk } from "../types";
import { PermissionCard } from "./PermissionCard";
import { PermModeMenu } from "./PermModeMenu";

const noop = () => {};
const card = (risk: PermissionRisk | undefined, lang: "en" = "en", extra: Partial<Perm> = {}, detailsOpen = false, note = false) => {
  const perm: Perm = { session_id: "s", request_id: "r", name: "Bash", input: { command: "npm test && git push origin main" }, reason: "", risk, ...extra };
  return renderToStaticMarkup(
    <LangContext.Provider value={lang}>
      <PermissionCard perm={perm} busy={false} error={false} onAnswer={noop} onDenyNote={note ? noop : undefined} detailsOpen={detailsOpen} />
    </LangContext.Provider>,
  );
};

const red: PermissionRisk = {
  tier: "block",
  reasons: [{ code: "GIT_PUSH_DEFAULT", title: "Push thẳng vào nhánh chính", detail: "…" }],
  level: "danger",
  codes: ["GIT_PUSH_DEFAULT", "BUILD_TEST"],
  segments: [
    { text: "npm test", level: "safe", codes: ["BUILD_TEST"] },
    { text: "git push origin main", level: "danger", codes: ["GIT_PUSH_DEFAULT"] },
  ],
  impact: { network: true, outside_workspace: false, deletes: false, admin: false, undoable: false },
  source: "agent",
  mode: "auto",
  deny_rule: "Bash(git push:*)",
};

describe("PermissionCard", () => {
  it("red card: title from the reason, level, the real command; Deny + Allow without Enter, no scope menu", () => {
    const out = card(red);
    expect(out).toContain("perm-level-danger");
    expect(out).toContain("<h4>Push straight to the main branch</h4>");
    expect(out).toContain('class="perm-risk perm-risk-danger">Dangerous</span>');
    expect(out).toContain('<span class="perm-prompt">$ </span>');
    expect(out).toContain("git push origin main");
    expect(out).toContain("Deny<kbd>Esc</kbd></button>");
    expect(out).toContain(">Allow</button>"); // no Enter on red cards
    expect(out).not.toContain("perm-caret");
    expect(out).not.toContain("Always allow");
    expect(out).not.toContain("perm-compact");
  });

  it("keeps the other reasons folded behind +N", () => {
    const out = card({ ...red, codes: ["GIT_PUSH_DEFAULT", "NET_ACCESS"], reasons: [] });
    expect(out).toContain('aria-expanded="false">+1 more</button>');
    expect(out).not.toContain('class="perm-reasons"');
    expect(card({ ...red, codes: ["GIT_PUSH_DEFAULT", "NET_ACCESS"], reasons: [] }, "en", {}, true)).toContain('class="perm-reasons"');
  });

  it("Bypass countdown card stays full, with the scope menu trigger and the countdown", () => {
    const out = card({ tier: "ask", reasons: [], level: "caution", codes: ["PKG_INSTALL"], allow_rule: "Bash(npm install:*)", countdown_s: 30 }, "en");
    expect(out).not.toContain("perm-compact");
    expect(out).toContain("Needs attention");
    expect(out).toContain('aria-label="Choose how long to allow"');
    expect(out).toContain("Allow<kbd>Enter</kbd></button>");
    expect(out).toContain("Deny<kbd>Esc</kbd></button>");
    expect(out).toContain("Refuses on its own in 30s");
  });

  it("one line (C) for a short low-risk command with a rule; ⌃ opens the full card", () => {
    const out = card({ tier: "ask", reasons: [], level: "caution", codes: ["PKG_INSTALL"], allow_rule: "Bash(npm install:*)" }, "en", { input: { command: "npm install zod@3.23.8" } });
    expect(out).toContain("perm-card perm-compact perm-level-caution");
    expect(out).toContain('<code class="perm-cmd1" title="npm install zod@3.23.8">npm install zod@3.23.8</code>');
    expect(out).toContain('<span class="perm-why1">Install a package</span>');
    expect(out).toContain('aria-label="Show the full card"');
    expect(out).not.toContain("<h4>");
  });

  it("a write card shows the file and its diff, and offers Deny with a note", () => {
    const safe: PermissionRisk = { tier: "auto", reasons: [], level: "safe", codes: ["FS_WRITE_WS"], allow_rule: "Edit(**)" };
    const out = card(safe, "en", {
      name: "Write",
      input: { file_path: "D:\\w\\hello.py", content: 'print("xin chào")\n' },
      preview: { path: "hello.py", before: "", after: 'print("xin chào")\n' },
    }, false, true);
    expect(out).toContain("<h4>Allow creating hello.py?</h4>");
    expect(out).toContain("New file");
    expect(out).toContain("diff-row add");
    expect(out).not.toContain("file_path");
    expect(out).toContain("Deny with a note");
    expect(out).not.toContain("perm-compact");
  });

  it("MCP tools show a key/value table with a JSON switch", () => {
    const out = card({ tier: "ask", reasons: [], level: "caution", codes: ["MCP_CALL"] }, "en", {
      name: "mcp__github__create_issue",
      input: { repo: "5ilence", title: "Fix tooltip flicker", labels: ["bug"] },
    });
    expect(out).toContain('<dl class="perm-kv"><dt>repo</dt><dd title="5ilence">5ilence</dd>');
    expect(out).toContain('<dd title="[&quot;bug&quot;]">[&quot;bug&quot;]</dd>');
    expect(out).toContain(">JSON</button>");
  });

  it("a key in the arguments: the reason comes first, and the place is named, not the value (T-379.2)", () => {
    const key = (secret_args: PermissionRisk["secret_args"]) => card({ tier: "ask", reasons: [], level: "caution", codes: ["SECRET_ARG", "MCP_CALL"], secret_args }, "en", { name: "mcp__github__create_issue", input: { body: "x" } });
    const out = key([{ arg: "body", kind: "GitHub token" }, { arg: "<b>x</b>", kind: "password or key" }]);
    expect(out).toContain("<h4>May send a key out</h4>");
    expect(out).toContain('<code class="perm-rule">body</code> (GitHub token)');
    expect(out).toContain("&lt;b&gt;x&lt;/b&gt;");
    expect(out).not.toContain("Always allow");
    expect(key([{ arg: "?", kind: "too long to check" }])).toContain("<span>The request is too long, so not all of it was checked.</span>");
  });

  it("an MCP tool with no parameters shows no empty table", () => {
    const out = card({ tier: "ask", reasons: [], level: "caution", codes: ["MCP_CALL"] }, "en", {
      name: "mcp__codex_apps__pets.list_pets",
      input: {},
    });
    expect(out).toContain("mcp__codex_apps__pets.list_pets");
    expect(out).not.toContain("perm-kv");
    expect(out).not.toContain("perm-body");
    expect(out).toContain(">JSON</button>");
  });

  it("full card: Allow ▾ first, then Deny, then Deny with a note; JSON last on the right", () => {
    const out = card({ tier: "ask", reasons: [], level: "caution", codes: ["MCP_CALL"], allow_rule: "mcp__github__create_issue" }, "en", {
      name: "mcp__github__create_issue",
      input: { repo: "5ilence" },
    }, false, true);
    const at = (s: string) => out.indexOf(s);
    expect(at("perm-allow")).toBeGreaterThan(-1);
    expect(at("perm-allow")).toBeLessThan(at("perm-deny"));
    expect(at("perm-deny")).toBeLessThan(at("Deny with a note"));
    expect(at("Deny with a note")).toBeLessThan(at('class="perm-spacer"'));
    expect(at('class="perm-spacer"')).toBeLessThan(at(">JSON</button>"));
  });

  it("a card without a level is drawn as dangerous and can still be answered", () => {
    const out = card({ tier: "ask", reasons: [{ code: "PKG_INSTALL", title: "Cài package", detail: "…" }], pattern: "npm install *" });
    expect(out).toContain("perm-level-danger");
    expect(out).toContain(">Allow</button>");
    expect(out).toContain("Deny<kbd>Esc</kbd></button>");
    expect(card(undefined)).toContain("perm-level-danger");
  });

  describe("asked by a rule (T-297)", () => {
    const ask = (rule: PermissionRisk["rule"], more: Partial<PermissionRisk> = {}, extra: Partial<Perm> = {}) =>
      card({ tier: "auto", reasons: [], level: "safe", codes: ["READ_CMD"], rule, ...more }, "en", { input: { command: "cat $f" }, ...extra });
    const plain = (html: string) => html.replace(/<[^>]+>/g, "").replace(/&#x27;/g, "'").replace(/&quot;/g, '"');

    it("ask rule: full card, the rule and its file, no Always allow, Allow and Deny stay", () => {
      const out = ask({ text: "Bash(npm install:*)", behavior: "ask", source: "claude-user" });
      expect(plain(out)).toContain("The rule Bash(npm install:*) in your Claude user settings asks every time.");
      expect(out).toContain('<code class="perm-rule">Bash(npm install:*)</code>');
      expect(out).toContain("<h4>Allow running this command?</h4>");
      expect(out).not.toContain("perm-compact");
      expect(out).not.toContain("perm-caret");
      expect(out).toContain("Allow<kbd>Enter</kbd></button>");
      expect(out).toContain("Deny<kbd>Esc</kbd></button>");
      expect(out.indexOf("perm-rule")).toBeLessThan(out.indexOf("lucide-info"));
    });

    it.each(["deny", "ask"] as const)("file not sure, %s rule: says it may touch a file of the rule", (behavior) => {
      const out = plain(ask({ text: "Read(.env)", behavior, source: "repo", unsure: true }));
      expect(out).toContain(`This command may touch a file covered by the ${behavior} rule Read(.env) in this repo's .claude/settings.json. 5ilence cannot tell for sure from the command's text, so it asks every time.`);
    });

    it("every source names a file, and none says whose rule it is", () => {
      const files = {
        user: "5ilence's permissions.yaml",
        project: "5ilence's permissions.yaml for this project",
        repo: "this repo's .claude/settings.json",
        "claude-user": "your Claude user settings",
        "claude-local": "this project's .claude/settings.local.json",
      } as const;
      for (const [source, file] of Object.entries(files)) {
        const out = plain(ask({ text: "Bash(npm:*)", behavior: "ask", source: source as keyof typeof files }));
        expect(out).toContain(`The rule Bash(npm:*) in ${file} asks every time.`);
        expect(out).not.toContain("our rule");
      }
    });

    it("a green call that leaves a trace (tier logged): the rule comes first too", () => {
      const out = ask({ text: "Bash(npm test:*)", behavior: "ask", source: "user" }, { tier: "logged", codes: ["BUILD_TEST"] });
      expect(out).toContain("<h4>Allow running this command?</h4>");
      expect(out.indexOf("perm-rule")).toBeLessThan(out.indexOf("lucide-info"));
    });

    it.each([
      ["PKG_INSTALL", "Install a package"],
      ["FS_DELETE", "Delete files"],
    ])("a yellow call that asks on its own (%s) keeps its heading and first reason, the rule comes after", (code, title) => {
      const out = ask({ text: "Bash", behavior: "ask", source: "repo" }, { tier: "ask", level: "caution", codes: [code] });
      expect(out).toContain(`<h4>${title}</h4>`);
      expect(out.indexOf("perm-rule")).toBeGreaterThan(out.indexOf("lucide-info"));
      expect(out).not.toContain("perm-caret");
    });

    it("red card: the danger stays the heading and the first reason, the rule comes after", () => {
      const out = card({ ...red, rule: { text: "Bash(git push:*)", behavior: "ask", source: "user" } });
      expect(out).toContain("<h4>Push straight to the main branch</h4>");
      expect(out.indexOf("perm-rule")).toBeGreaterThan(out.indexOf("lucide-info"));
      expect(out).toContain(">Allow</button>");
    });

    it("a file card keeps its preview and heading", () => {
      const out = ask({ text: "Edit(src/**)", behavior: "ask", source: "repo" }, { tier: "logged", codes: ["WRITE_WS"] }, { name: "Write", input: {}, preview: { path: "src/a.ts", before: "", after: "x\n" } });
      expect(out).toContain("<h4>Allow creating a.ts?</h4>");
      expect(out).toContain("diff-row add");
      expect(out).toContain('<code class="perm-rule">Edit(src/**)</code>');
    });

    it("rule text is plain text: markup escaped, hidden characters boxed, placeholders left alone, no tooltip", () => {
      const out = ask({ text: "Read(<b>safe</b>\u202e{file}{rule})", behavior: "deny", source: "repo", unsure: true });
      expect(out).toContain("Read(&lt;b&gt;safe&lt;/b&gt;");
      expect(out).toContain('data-code="U+202E"');
      expect(out).toContain("{file}{rule})</code>");
      expect(out).not.toMatch(/title="[^"]*safe/);
    });
  });

  it("marks the flagged segment of the real command, with the reason as tooltip", () => {
    const out = card(red);
    expect(out).toContain('<mark class="perm-mark perm-mark-danger" title="Push straight to the main branch">git push origin main</mark>');
    expect(out).not.toContain('perm-mark-danger" title="">npm test');
  });
});


describe("risk code texts", () => {
  it("explain every policy code", () => {
    const policy = parseYaml(readFileSync(new URL("../../../../../packages/core/policy/default_policy.yaml", import.meta.url), "utf8")) as { codes: Record<string, unknown> };
    const codes = Object.keys(policy.codes).sort();
    expect([...riskTextCodes()].sort()).toEqual(codes);
    expect(riskText("DISK_DESTROY", "en")?.safer).toBeTruthy();
    expect(riskText("NOPE")).toBeNull();
  });
});

describe("PermModeMenu", () => {
  it("shows the current mode; Bypass is red", () => {
    const html = (mode: "auto" | "bypass") =>
      renderToStaticMarkup(
        <LangContext.Provider value="en">
          <PermModeMenu mode={mode} onMode={noop} coreOn bypassEnabled />
        </LangContext.Provider>,
      );
    expect(html("auto")).toContain("<span>Auto</span>");
    expect(html("auto")).not.toContain("default");
    expect(html("bypass")).toContain("perm-trigger-bypass");
    expect(html("bypass")).toContain("Bypass permissions");
  });

  it("Ask / Plan: a Read-only label, not a picker (T-139)", () => {
    const out = renderToStaticMarkup(
      <LangContext.Provider value="en">
        <PermModeMenu mode="bypass" onMode={noop} coreOn bypassEnabled readOnly />
      </LangContext.Provider>,
    );
    expect(out).toContain("<span>Read-only</span>");
    expect(out).not.toContain("<button");
    expect(out).not.toContain("Bypass");
  });
});
