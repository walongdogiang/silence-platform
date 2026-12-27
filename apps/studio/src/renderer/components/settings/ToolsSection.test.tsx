import type { ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { LangContext } from "../../i18n";
import type { McpServerView } from "../../types";
import { ToolForm } from "./ToolForm";
import { ToolServerView } from "./ToolServer";
import { ToolList } from "./ToolsSection";

const noop = () => {};
const render = (el: JSX.Element) => renderToStaticMarkup(<LangContext.Provider value="en">{el}</LangContext.Provider>);
const S: McpServerView = { id: "a", name: "files", revision: 3, enabled: true, approved: true, tools: 2, allowed: [], type: "stdio", command: "npx", args: ["-y", "x@1.0.0"], vars: [{ name: "API_KEY", secret: true }, { name: "MODE", secret: false, value: "fast" }] };
const W: McpServerView = { id: "b", name: "web", revision: 1, enabled: false, approved: false, tools: 0, allowed: [], type: "http", origin: "https://h.example", vars: [] };
const list = (p: Partial<ComponentProps<typeof ToolList>>) => render(<ToolList result={null} error="" working={false} onAdd={noop} onOpen={noop} onEnabled={noop} onReset={noop} onRetry={noop} {...p} />);
const page = (server: McpServerView, p: Partial<ComponentProps<typeof ToolServerView>> = {}) =>
  render(<ToolServerView server={server} approved={[]} check={{ at: "idle" }} working={false} error="" onCheck={noop} onStop={noop} onApprove={noop} onEnabled={noop} onRevoke={noop} onEdit={noop} onRemove={noop} {...p} />);
const tool = (name: string, description = "") => ({ name, ...(description ? { description } : {}), inputSchema: { type: "object" } });
const found = (over = {}) => ({ at: "done" as const, found: { revision: 1, hash: "h", approved: false, skipped: 0, tools: [tool("echo", "Says it")], ...over } });

describe("the list", () => {
  it("says what each server is doing: a switch once approved, Review before", () => {
    const out = list({ result: { state: "ok", servers: [S, W, { ...W, id: "c", changed: true }, { ...S, id: "d", enabled: false }] } });
    for (const x of ["On · 2 tools", "Off · 2 tools", "Not checked yet", "Tools changed, turned off", "npx -y x@1.0.0", "https://h.example/…"]) expect(out).toContain(x);
    expect(out.match(/role="switch"/g)).toHaveLength(2);
    expect(out.match(/>Review</g)).toHaveLength(2);
  });

  it("empty, reading, not read, without a key, and locked are told apart", () => {
    expect(list({ result: { state: "ok", servers: [] } })).toContain("No servers yet");
    expect(list({})).toContain("Reading the servers");
    const failed = list({ error: "The core is not running (see Output)." });
    expect(failed).toContain("Try again");
    expect(failed).not.toContain("Add server");
    const none = list({ result: { state: "no_key", servers: [] } });
    expect(none).toContain("secure storage is not available");
    expect(none).not.toContain("<button");
    const locked = list({ result: { state: "locked", servers: [] } });
    expect(locked).toContain("Start a new list");
    expect(locked).not.toContain("Add server");
  });
});

describe("a server", () => {
  it("shows what will run, argument by argument, before the button that runs it; a secret only as saved", () => {
    const out = page({ ...S, approved: false, enabled: false });
    expect(out.indexOf("x@1.0.0")).toBeLessThan(out.indexOf("Check tools"));
    expect(out).toContain("5ilence starts this program now, outside any chat. Only do this if you trust it.");
    expect(out).toContain("API_KEY = <span role=\"img\" aria-label=\"Secret, saved\"");
    expect(out).toContain("MODE = fast");
    expect(out).not.toContain('role="switch"');
    expect(page(W)).toContain("connects to this address now");
  });

  it("while it is checked it can be stopped; a failure has the server's words as they are", () => {
    const running = page(W, { check: { at: "running" } });
    expect(running).toContain("Cancel");
    expect(running).not.toContain("Check tools");
    expect(page(S, { check: { at: "idle", stopped: true } })).toContain("does not run any more");
    const failed = page(S, { check: { at: "failed", message: "It ended.", detail: "**no** <b>x</b> \u202e" } });
    expect(failed).toContain("**no** &lt;b&gt;x&lt;/b&gt;");
    expect(failed).toContain('data-code="U+202E"');
  });

  it("what was found can be approved unless it was before; hidden characters are shown", () => {
    const out = page(W, { check: found({ tools: [tool("echo", "Says\u200b it\n[link](http://x)")], skipped: 2 }) });
    expect(out).toContain("Approve and turn on");
    expect(out).toContain('data-code="U+200B"');
    expect(out).toContain("[link](http://x)");
    for (const c of ["\u034f", "\u206a", "\u2800", "\ufe01"]) expect(page(W, { check: found({ tools: [tool("a", `x${c}`)] }) })).toContain(`data-code="U+${c.charCodeAt(0).toString(16).toUpperCase().padStart(4, "0")}"`);
    expect(out).toContain("2 tools are left out");
    expect(out).toContain("&quot;inputSchema&quot;");
    expect(page(S, { check: found({ approved: true }) })).not.toContain("Approve and turn on");
    expect(page(S, { check: found() })).toContain("not the tools you approved before");
    const none = page(W, { check: found({ tools: [] }) });
    expect(none).toContain("offers no tools");
    expect(none).not.toContain("Approve and turn on");
  });

  it("the approved tools are there without a check, and one that changed says so", () => {
    expect(page(S, { approved: [tool("echo"), tool("leak")] })).toContain("Tools · 2");
    expect(page({ ...W, changed: true })).toContain("other tools than the ones you approved");
  });

  it("lists what is always allowed; Revoke all only from two", () => {
    expect(page(S)).toContain("Chats ask before each call");
    const one = page({ ...S, allowed: [{ dir: "D:\\Work", tool: "echo" }] });
    expect(one).toContain('aria-label="Revoke echo in D:\\Work"');
    expect(one).not.toContain("Revoke all");
    expect(page({ ...S, allowed: [{ dir: "D:\\Work", tool: "echo" }, { dir: "D:\\b", tool: "echo" }] })).toContain("Revoke all");
  });
});

describe("the form", () => {
  const form = (server?: McpServerView) => render(<ToolForm server={server} onDirty={noop} onSaved={noop} onCancel={noop} />);
  it("a new one is a program on this PC; saving starts nothing", () => {
    const out = form();
    expect(out).toContain("Saving starts nothing");
    expect(out).toContain('aria-checked="true" class="on">Program on this PC');
  });

  it("a kept secret is masked and empty; a kept address is told, not filled in", () => {
    const out = form(S);
    expect(out).toMatch(/<textarea[^>]*class="set-input tool-value masked"[^>]*placeholder="Saved\. Leave empty to keep it\."[^>]*aria-label="Value of API_KEY"/);
    expect(out).toContain("A new key does not, if its name says");
    const web = form({ ...W, vars: [{ name: "Authorization", secret: true }] });
    expect(web).toContain("Saved: https://h.example/…. Leave empty to keep it.");
    expect(web).toMatch(/inputMode="url"[^>]*value=""/i);
  });
});
