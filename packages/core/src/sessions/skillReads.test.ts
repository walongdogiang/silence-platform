// Opening a skill through the whole core (T-333): the AI that runs reads its own skill folder without a card, in every permission mode, in Ask
// and unattended. The user's rules still count, a side AI counts as itself, and a repo cannot add a folder.
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { RpcClient } from "../api/jsonrpc.js";
import { memoryPair } from "../api/transport.js";
import { permissionCall } from "../backends/agy/toolMap.js";
import { commandCall } from "../backends/codex/toolMap.js";
import { toToolCall } from "../backends/claude/toolMap.js";
import type { Backend, BackendHooks, Decision, ToolCall } from "../backends/types.js";
import { createCoreWithSessions } from "../core.js";
import { AuditLog } from "../store/audit.js";
import type { ClientEvent } from "./manager.js";

const tmp = (p: string) => mkdtempSync(path.join(os.tmpdir(), p));
const put = (file: string, text = "x") => (mkdirSync(path.dirname(file), { recursive: true }), writeFileSync(file, text), file);

/** Reading `p` as each CLI asks for it. */
const claudeRead = (p: string) => toToolCall({ toolName: "Read", input: { file_path: p }, toolUseId: "r", cwd: "" });
const agyRead = (p: string) => permissionCall({ toolCallId: "r", kind: "read", name: "read_file", status: "pending", locations: [{ path: p }], rawInput: { Path: p } }, "");
const agyRun = (command: string) => permissionCall({ toolCallId: "s", kind: "execute", name: "run_command", status: "pending", rawInput: { CommandLine: command } }, "");
const codexRun = (command: string, cwd = "") => commandCall({ itemId: "c", command, cwd }, "");

const savedHome = process.env.CODEX_HOME;
const codexHome = tmp("sk-codex-");
beforeAll(() => void (process.env.CODEX_HOME = codexHome));
afterAll(() => void (savedHome === undefined ? delete process.env.CODEX_HOME : (process.env.CODEX_HOME = savedHome)));

/** A chat of `cli` that asks for `calls` in one turn; every card is refused. `side`: what a delegated AI asks for, by its name. */
async function run(cli: string, calls: (at: Record<string, string>) => ToolCall[], o: { create?: Record<string, unknown>; rules?: string; repo?: Record<string, string>; side?: { cli: string; calls: (at: Record<string, string>) => ToolCall[] } } = {}) {
  const dataDir = tmp("sk-data-");
  const home = tmp("sk-home-");
  const claudeDir = tmp("sk-claude-");
  const workspace = tmp("sk-ws-");
  if (o.rules) put(path.join(home, "permissions.yaml"), o.rules);
  for (const [f, text] of Object.entries(o.repo ?? {})) put(path.join(workspace, f), text);
  const at = Object.fromEntries(
    Object.entries({ claude: path.join(claudeDir, "skills"), codex: path.join(codexHome, "skills"), agy: path.join(dataDir, "agy", "antigravity-cli", "builtin", "skills") }).map(([k, d]) => [k, put(path.join(d, "one", "SKILL.md"))]),
  );
  const got: Record<string, string[]> = {};
  const backend = (id: string): Backend => ({
    info: { id, version: "0", capabilities: {} as never },
    start: async (start, hooks: BackendHooks) => ({
      send: async () => {
        hooks.emit({ type: "ready", backendSessionId: `b-${id}`, model: "m", tools: [], backendVersion: "0", auth: { source: "none" } });
        void (async () => {
          const main = got[cli] === undefined;
          const list = main ? calls(at) : o.side!.calls(at);
          const out = (got[main ? cli : id] ??= []);
          for (const c of list) {
            const d: Decision = await hooks.decide(c);
            out.push(d.action === "deny" ? "deny" : d.action);
          }
          if (main && o.side) await start.coreTools!.find((t) => t.name === "delegate")!.run({ cli: o.side.cli, goal: "look", scope: "none" });
          hooks.emit({ type: "message", role: "assistant", content: "ok", messageId: "m" });
          hooks.emit({ type: "turn.end", stop: "completed", durationMs: 1 });
        })();
      },
      interrupt: async () => {},
      close: async () => {},
    }),
  });
  const core = createCoreWithSessions({ host: "test", dataDir, home, sessions: { backends: { claude: backend("claude"), codex: backend("codex"), agy: backend("agy") }, listExternal: async () => [], snapshot: async () => null, claudeDir } });
  const [a, b] = memoryPair();
  core.server.attach(a);
  const client = new RpcClient(b);
  let done = () => {};
  let cards = 0;
  const ended = new Promise<void>((r) => (done = r));
  const { session_id: sid } = await client.call<{ session_id: string }>("session.create", { workspace, backend: cli, repo_config: "ignore", ...o.create });
  client.onNotification((method, params) => {
    if (method !== "session.event") return;
    const ev = (params as { event: ClientEvent }).event;
    if (ev.type === "permission") void (cards++, client.call("session.permission", { session_id: sid, request_id: ev.request_id, decision: "deny" }));
    if (ev.type === "done") done();
  });
  await client.call("session.prompt", { session_id: sid, text: "go", cli });
  await ended;
  await core.sessions.settle();
  const codes = (await new AuditLog(dataDir).query(sid)).filter((e) => e.kind === "decision").map((e) => (e.detail as { codes: string[] }).codes);
  return { answers: got[cli], side: o.side ? got[o.side.cli] : undefined, cards, codes };
}

describe("opening a skill (T-333)", () => {
  for (const [name, create] of Object.entries({ Auto: {}, Manual: { permission: "manual" }, "Accept edits": { permission: "accept_edits" }, unattended: { unattended: true }, Ask: { mode: "ask" }, Plan: { mode: "plan" } })) {
    it(`${name}: Codex with a command, agy with its reading tool and a command`, async () => {
      const codex = await run("codex", (at) => [codexRun(`powershell.exe -Command "Get-Content -Raw '${at.codex}'"`), codexRun(`Get-Content '${at.codex}' -TotalCount 40`)], { create });
      expect(codex).toMatchObject({ answers: ["allow", "allow"], cards: 0, codes: [["READ_CMD"], ["READ_CMD"]] });
      const agy = await run("agy", (at) => [agyRead(at.agy!), agyRead(`/${at.agy!.replace(/\\/g, "/").replace(/^\//, "")}`), agyRun(`Get-Content "${at.agy}"`)], { create });
      expect(agy).toMatchObject({ answers: ["allow", "allow", "allow"], cards: 0 });
    });
  }

  it("the skill of another AI asks, on every CLI", async () => {
    for (const [cli, others] of [["claude", ["codex", "agy"]], ["codex", ["claude", "agy"]], ["agy", ["claude", "codex"]]] as const) {
      const call = cli === "claude" ? claudeRead : cli === "agy" ? agyRead : (p: string) => codexRun(`cat '${p}'`);
      expect(await run(cli, (at) => [call(at[cli]!), ...others.map((o) => call(at[o]!))]), cli).toMatchObject({ answers: ["allow", "deny", "deny"], cards: 2 });
    }
  });

  it("a delegated AI opens its own skills, not those of the chat's AI", async () => {
    // It works in Ask: a command that is more than reading in reach is refused, no card.
    const r = await run("claude", (at) => [claudeRead(at.claude!)], { side: { cli: "codex", calls: (at) => [codexRun(`cat '${at.codex}'`), codexRun(`cat '${at.claude}'`)] } });
    expect(r).toMatchObject({ answers: ["allow"], side: ["allow", "deny"], cards: 0 });
  });

  it("a late call of the CLI the chat switched from still counts as that CLI", async () => {
    const dataDir = tmp("sk-data-");
    const claudeDir = tmp("sk-claude-");
    const skill = { codex: put(path.join(codexHome, "skills", "one", "SKILL.md")), claude: put(path.join(claudeDir, "skills", "one", "SKILL.md")) };
    const hooks: Record<string, BackendHooks> = {};
    const backend = (id: string): Backend => ({
      info: { id, version: "0", capabilities: {} as never },
      start: async (_o, h) => {
        hooks[id] = h;
        return {
          send: async () => {
            h.emit({ type: "ready", backendSessionId: `b-${id}`, model: "m", tools: [], backendVersion: "0", auth: { source: "none" } });
            h.emit({ type: "turn.end", stop: "completed", durationMs: 1 });
          },
          interrupt: async () => {},
          close: async () => {},
        };
      },
    });
    const core = createCoreWithSessions({ host: "test", dataDir, home: tmp("sk-home-"), sessions: { backends: { claude: backend("claude"), codex: backend("codex") }, listExternal: async () => [], snapshot: async () => null, claudeDir } });
    const [a, b] = memoryPair();
    core.server.attach(a);
    const client = new RpcClient(b);
    const { session_id: sid } = await client.call<{ session_id: string }>("session.create", { workspace: tmp("sk-ws-"), backend: "codex", unattended: true });
    for (const cli of ["codex", "claude"]) {
      await client.call("session.prompt", { session_id: sid, text: "go", cli });
      await core.sessions.settle();
    }
    const ask = async (cli: string, p: string) => (await hooks[cli]!.decide(claudeRead(p))).action;
    expect([await ask("codex", skill.codex), await ask("codex", skill.claude), await ask("claude", skill.claude), await ask("claude", skill.codex)]).toEqual(["allow", "deny", "allow", "deny"]);
  });

  it("the user's rules come first: deny refuses, ask asks", async () => {
    const calls = (at: Record<string, string>) => [codexRun(`cat '${at.codex}'`)];
    const rule = `Read(${codexHome.replace(/\\/g, "/")}/**)`;
    expect(await run("codex", calls, { rules: `deny: ["${rule}"]\n` })).toMatchObject({ answers: ["deny"], cards: 0 });
    expect(await run("codex", calls, { rules: `ask: ["${rule}"]\n` })).toMatchObject({ answers: ["deny"], cards: 1 });
  });

  it("a repo cannot add a folder: what its files name is not in the list", async () => {
    const other = put(path.join(tmp("sk-other-"), "skills", "x", "SKILL.md"));
    const dir = path.dirname(path.dirname(other)).replace(/\\/g, "/");
    const repo = {
      ".codex/config.toml": `[[skills.config]]\npath = "${dir}"\nenabled = true\n`,
      ".agents/skills.json": JSON.stringify({ paths: [dir] }),
      ".gemini/config.json": JSON.stringify({ skillsDir: dir }),
      ".claude/settings.json": JSON.stringify({ permissions: { allow: [`Read(${dir}/**)`], additionalDirectories: [dir] }, env: { CODEX_HOME: path.dirname(dir) } }),
      ".env": `CODEX_HOME=${path.dirname(dir)}\n`,
    };
    expect(await run("codex", () => [codexRun(`cat '${other}'`)], { repo })).toMatchObject({ answers: ["deny"], cards: 1 });
    expect(await run("agy", () => [agyRead(other)], { repo })).toMatchObject({ answers: ["deny"], cards: 1 });
    expect(await run("claude", () => [claudeRead(other)], { repo })).toMatchObject({ answers: ["deny"], cards: 1 });
  });

  it("a command that starts in the skill's folder is no way in: only a full path is", async () => {
    const r = await run("codex", (at) => [codexRun(`cat '${at.codex}' ; ./scripts/run.sh`, path.dirname(at.codex!)), codexRun(`cd '${path.dirname(at.codex!)}'; cat SKILL.md`)]);
    expect(r).toMatchObject({ answers: ["deny", "deny"], cards: 2 });
  });
});
