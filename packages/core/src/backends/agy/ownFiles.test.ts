import { execFileSync } from "node:child_process";
import { linkSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { AcpToolCall } from "../shared/acp/protocol.js";
import { MCP_CALL } from "./fixtures.testkit.js";
import { isOwnFile, type AgyOwn } from "./ownFiles.js";

const windows = process.platform === "win32";
const CONV = "94597602-b159-4e62-8b21-5921d92f146d";
const SERVER = "silence_ab12cd34";

/** agy's file calls as 1.6.0 sends them (2026-12-23). */
const call = (kind: string, name: string, p: string, extra: Record<string, unknown> = {}): AcpToolCall => ({
  toolCallId: "c1", kind, name, status: "pending", locations: [{ path: p }], rawInput: { Path: p, ...extra },
  ...(kind === "edit" ? { content: [{ type: "diff", path: p, newText: "x" }] } : {}),
});
const write = (p: string) => call("edit", "write_file", p, { Content: "# Plan\n", ArtifactMetadata: { Summary: "s", UserFacing: true } });
const edit = (p: string) => call("edit", "edit_file", p, { Target: "a", Replacement: "b" });
const read = (p: string) => call("read", "read_file", p);

/** agy's folder on disk, with this conversation, another one, and the descriptions of two chats' core tools. */
function setup() {
  const dir = path.join(mkdtempSync(path.join(os.tmpdir(), "agy-own-")), "agy");
  const cli = path.join(dir, "antigravity-cli");
  for (const d of [`brain/${CONV}/.system_generated`, `brain/${CONV}/scratch`, "brain/other-conv", `mcp/${SERVER}`, "mcp/silence_00000000", "skills"]) mkdirSync(path.join(cli, d), { recursive: true });
  for (const f of ["settings.json", `mcp/${SERVER}/delegate.json`, `mcp/${SERVER}/extra.json`, "mcp/silence_00000000/delegate.json"]) writeFileSync(path.join(cli, f), "{}");
  const own: AgyOwn = { dir, conversation: CONV, core: { server: SERVER, has: (n) => ["delegate", "browser_open", "core_wait"].includes(n) } };
  const at = (p: string) => path.join(cli, ...p.split("/"));
  return { own, cli, at, plan: at(`brain/${CONV}/implementation_plan.md`), tool: at(`mcp/${SERVER}/delegate.json`) };
}

describe("agy's own files: the plan it writes (T-255)", () => {
  it("a Markdown file right in this conversation's folder, new or not, also before that folder exists", () => {
    const t = setup();
    for (const f of [write, edit]) expect(isOwnFile(f(t.plan), t.own)).toBe(true);
    writeFileSync(t.plan, "# Plan\n");
    for (const f of [write, edit]) expect(isOwnFile(f(t.plan), t.own)).toBe(true);
    for (const n of ["task.md", "Kế hoạch 2.md", "walk-through_v1.2.md", "console.md", "com1-notes.md"]) expect(isOwnFile(write(t.at(`brain/${CONV}/${n}`)), t.own), n).toBe(true);
    expect(isOwnFile(write(t.at("brain/new-conv/plan.md")), { ...t.own, conversation: "new-conv" })).toBe(true);
    // Only the plan needs no core tools.
    expect(isOwnFile(write(t.plan), { dir: t.own.dir, conversation: CONV })).toBe(true);
  });

  it.runIf(windows)("Windows: slashes and agy's `/C:/` form do not matter; letter case does", () => {
    const t = setup();
    const fwd = t.plan.replace(/\\/g, "/");
    expect(isOwnFile({ ...write(t.plan), locations: [{ path: `/${fwd}` }], content: [{ type: "diff", path: fwd }] }, t.own)).toBe(true);
    // A case-sensitive folder can hold `brain/<ID IN CAPITALS>`, a link, beside the real one.
    for (const p of [t.at(`brain/${CONV.toUpperCase()}/implementation_plan.md`), t.at(`BRAIN/${CONV}/implementation_plan.md`), t.plan.toUpperCase()]) expect(isOwnFile(write(p), t.own), p).toBe(false);
    // The Kelvin sign: `k` in lower case, another name on disk.
    const k = { ...t.own, dir: `${t.own.dir}k` };
    expect(isOwnFile(write(path.join(`${t.own.dir}\u212a`, "antigravity-cli", "brain", CONV, "plan.md")), k)).toBe(false);
  });

  it.runIf(windows)("Windows: a junction to a volume, which `lstat` does not call a link", () => {
    const t = setup();
    const target = t.at("skills");
    const volume = execFileSync("mountvol", [`${target.slice(0, 2)}\\`, "/L"], { encoding: "utf8" }).trim();
    execFileSync("cmd", ["/d", "/c", "mklink", "/J", t.at("brain/volume-conv"), path.join(volume, target.slice(3))]);
    expect(isOwnFile(write(t.at("brain/volume-conv/plan.md")), { ...t.own, conversation: "volume-conv" })).toBe(false);
  });

  it.runIf(!windows)("elsewhere letter case and backslashes name another file", () => {
    const t = setup();
    expect(isOwnFile(write(t.at(`BRAIN/${CONV}/plan.md`)), t.own)).toBe(false);
    expect(isOwnFile(write(`${t.cli}/brain/${CONV}\\plan.md`), t.own)).toBe(false);
  });

  it("nothing else in agy's folder or the core data", () => {
    const t = setup();
    const not = [
      "settings.json", `mcp/${SERVER}/delegate.json`, `mcp/${SERVER}/plan.md`, "skills/SKILL.md", "brain/plan.md", "brain/other-conv/plan.md", `brainx/${CONV}/plan.md`,
      `brain/${CONV}`, `brain/${CONV}x/plan.md`, `brain/${CONV}/.system_generated/plan.md`, `brain/${CONV}/scratch/plan.md`, `brain/${CONV}/.plan.md`, `brain/${CONV}/.md`,
      `brain/${CONV}/run.ps1`, `brain/${CONV}/implementation_plan.md.metadata.json`, `brain/${CONV}/plan.md.`, `brain/${CONV}/plan.md `, `brain/${CONV}/a.md:b.md`, `brain/${CONV}/x:y.md`,
      `brain/${CONV}/%2e%2e%2fsettings.md`, `brain/${CONV}/IMPLEM~1.md`, `brain/${CONV}/a\nb.md`,
      `brain/${CONV}/nul.md`, `brain/${CONV}/COM1.md`, `brain/${CONV}/lpt¹.md`, `brain/${CONV}/con .md`,
    ];
    for (const p of not) for (const f of [write, edit]) expect(isOwnFile(f(`${t.cli}${path.sep}${p.replaceAll("/", path.sep)}`), t.own), p).toBe(false);
    for (const p of [path.join(t.own.dir, "strict-check.json"), path.join(t.own.dir, "..", "audit.jsonl"), path.join(t.own.dir, "..", "chats", "c1", "plan.md"), "plan.md", "", "~/plan.md"]) expect(isOwnFile(write(p), t.own), p).toBe(false);
  });

  it("`..`, a doubled slash, a relative or device path is no match, wherever it leads", () => {
    const t = setup();
    const folder = path.dirname(t.plan);
    const s = path.sep;
    for (const p of [`${folder}${s}..${s}..${s}settings.json`, `${folder}${s}..${s}${CONV}${s}plan.md`, `${folder}${s}.${s}plan.md`, `${folder}${s}${s}plan.md`, path.join("agy", path.relative(t.own.dir, t.plan)), `\\\\?\\${t.plan}`, `file:///${t.plan}`, ` ${t.plan}`, `"${t.plan}"`]) {
      expect(isOwnFile(write(p), t.own), p).toBe(false);
    }
  });

  it("an unknown conversation opens nothing", () => {
    const t = setup();
    for (const conversation of ["", ".", "..", "../mcp", `${CONV}/scratch`, "a b"]) {
      expect(isOwnFile(write(`${t.cli}${path.sep}brain${path.sep}${conversation}${path.sep}plan.md`), { ...t.own, conversation }), conversation).toBe(false);
      expect(isOwnFile(write(path.join(t.cli, "brain", "plan.md")), { ...t.own, conversation }), conversation).toBe(false);
    }
  });

  it("links: out of the folder, in place of the folder or of the file, to nothing, and hard links", () => {
    const t = setup();
    const link = (to: string, at: string) => symlinkSync(to, at, "junction");
    link(t.at("skills"), t.at(`brain/${CONV}/linked.md`));
    expect(isOwnFile(write(t.at(`brain/${CONV}/linked.md`)), t.own), "junction named like a plan").toBe(false);
    link(t.at("gone"), t.at(`brain/${CONV}/dangling.md`));
    expect(isOwnFile(write(t.at(`brain/${CONV}/dangling.md`)), t.own), "link to nothing").toBe(false);
    linkSync(t.at("settings.json"), t.at(`brain/${CONV}/hard.md`));
    expect(isOwnFile(write(t.at(`brain/${CONV}/hard.md`)), t.own), "hard link to settings.json").toBe(false);
    link(t.at("skills"), t.at("brain/linked-conv"));
    expect(isOwnFile(write(t.at("brain/linked-conv/plan.md")), { ...t.own, conversation: "linked-conv" }), "the conversation's folder is a junction").toBe(false);
    rmSync(t.at("brain"), { recursive: true });
    link(t.at("skills"), t.at("brain"));
    expect(isOwnFile(write(t.plan), t.own), "brain/ is a junction").toBe(false);
    // A link above agy's folder is the user's own set-up (a moved profile).
    const moved = `${t.own.dir}-moved`;
    const u = setup();
    link(u.own.dir, moved);
    expect(isOwnFile(write(path.join(moved, "antigravity-cli", "brain", CONV, "plan.md")), { ...u.own, dir: moved })).toBe(true);
  });

  it("every path the call names must be that file", () => {
    const t = setup();
    const settings = t.at("settings.json");
    const ok = write(t.plan);
    const mixed: AcpToolCall[] = [
      { ...ok, locations: [{ path: settings }] },
      { ...ok, locations: [{ path: t.plan }, { path: settings }] },
      { ...ok, locations: [{ path: t.plan }, {}] },
      { ...ok, locations: [] },
      { ...ok, locations: undefined },
      { ...ok, content: [{ type: "diff", path: settings, newText: "{}" }] },
      { ...ok, content: [{ type: "diff", newText: "{}" }] },
      ...["path", "PATH", "TargetFile", "Destination", "newPath", "to"].flatMap((k) => [settings, [settings], { p: settings }].map((v) => ({ ...ok, rawInput: { ...ok.rawInput, [k]: v } }))),
      { ...ok, rawInput: { TargetFile: t.plan, Content: "x" } },
      { ...ok, rawInput: { Path: [t.plan] } },
      { ...ok, rawInput: { Path: settings } },
      { ...ok, rawInput: undefined },
    ];
    for (const c of mixed) expect(isOwnFile(c, t.own), JSON.stringify(c)).toBe(false);
    expect(isOwnFile({ ...ok, rawInput: { ...ok.rawInput, TargetFile: t.plan, Destination: "" } }, t.own)).toBe(true);
  });

  it("only agy's file writing tools: no command, delete, move, fetch, search, MCP call or unknown tool", () => {
    const t = setup();
    for (const kind of ["execute", "delete", "move", "fetch", "search", "read", "other", "think"]) expect(isOwnFile({ ...write(t.plan), kind }, t.own), kind).toBe(false);
    for (const name of ["run_command", "delete_file", "WRITE_FILE", "mcp_x_write_file", undefined]) expect(isOwnFile({ ...write(t.plan), name }, t.own), String(name)).toBe(false);
    expect(isOwnFile({ ...MCP_CALL("other_srv", "write_file", { Path: t.plan }), locations: [{ path: t.plan }] }, t.own)).toBe(false);
  });
});

describe("agy's own files: the core tool descriptions it reads (T-262)", () => {
  it("one of this chat's core tools, on this chat's server", () => {
    const t = setup();
    for (const n of ["delegate", "browser_open", "core_wait"]) expect(isOwnFile(read(t.at(`mcp/${SERVER}/${n}.json`)), t.own), n).toBe(true);
  });

  it("no other file, server or tool; no write; nothing without core tools", () => {
    const t = setup();
    for (const p of ["mcp/silence_00000000/delegate.json", `mcp/${SERVER}/extra.json`, `mcp/${SERVER}/delegate.json.bak`, `mcp/${SERVER}/delegate`, `mcp/${SERVER}/.json`, `mcp/${SERVER}`, `mcp/${SERVER}/x/delegate.json`, "mcp/delegate.json", "settings.json", `brain/${CONV}/implementation_plan.md`, "brain/delegate.json"]) {
      expect(isOwnFile(read(t.at(p)), t.own), p).toBe(false);
    }
    for (const f of [write, edit]) expect(isOwnFile(f(t.tool), t.own)).toBe(false);
    for (const kind of ["search", "execute", "edit"]) expect(isOwnFile({ ...read(t.tool), kind }, t.own), kind).toBe(false);
    expect(isOwnFile({ ...read(t.tool), name: "list_dir" }, t.own)).toBe(false);
    expect(isOwnFile(read(t.tool), { dir: t.own.dir, conversation: CONV }), "a side AI has no core tools").toBe(false);
    symlinkSync(t.at("skills"), t.at(`mcp/${SERVER}/browser_open.json`), "junction");
    expect(isOwnFile(read(t.at(`mcp/${SERVER}/browser_open.json`)), t.own), "a link").toBe(false);
  });
});
