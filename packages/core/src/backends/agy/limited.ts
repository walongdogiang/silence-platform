// agy in a repository whose own config the user did not approve (T-326; agy 1.6.0, 2026-12-25; docs/adapters/agy-acp.md → Cấu hình
// của repo). `agy acp` has no switch for that: only an agent that inherits nothing leaves the repository's hooks, plugins, MCP servers
// and agents alone. It has fewer tools than agy's own agent, so it is used for nothing else.
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

/** agy asks nobody before `manage_task` types into a running command: this hook makes it ask. Broken JSON would let it through, and `sh` takes the quotes away. */
const ASK = process.platform === "win32" ? 'echo {"decision":"ask"}' : `echo '{"decision":"ask"}'`;
export const TASK_GUARD = { silence: { PreToolUse: [{ matcher: "manage_task", hooks: [{ type: "command", command: ASK, timeout: 60 }] }] } };

/** What `manage_task` does without starting or changing anything: a look at agy's own commands, and the end of one. */
const LOOKS = new Set<unknown>(["list", "status", "kill"]);
export const isTaskLook = (t: { name?: unknown; rawInput?: Record<string, unknown> }) => t.name === "manage_task" && LOOKS.has(t.rawInput?.Action);
export const isTaskTyping = (t: { name?: unknown; rawInput?: Record<string, unknown> }) => t.name === "manage_task" && !isTaskLook(t);

const readJson = (file: string): Record<string, unknown> => {
  try {
    const v = JSON.parse(readFileSync(file, "utf8")) as unknown;
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
};

function writeNew(file: string, body: string): void {
  if (existsSync(file) && readFileSync(file, "utf8") === body) return;
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, body);
}

/** The guard for agy's own agent, in the settings folder of the core; hooks of others in there stay. */
export function ensureTaskGuard(dir: string): void {
  const file = path.join(dir, "config", "hooks.json");
  writeNew(file, `${JSON.stringify({ ...readJson(file), ...TASK_GUARD }, null, 2)}\n`);
}

const agentsDir = (dir: string) => path.join(dir, "silence-agents");
const PREFIX = "silence-limited-";

const agentFile = (name: string) => `---
name: ${name}
description: Works in a repository whose own configuration is not trusted
mainAgent: true
subagent: false
inheritCustomizations: false
inheritMcp: false
excludeDefaultComponents: false
tools: [read_file, write_file, edit_file, run_command, search_web]
hooks: [hooks.json]
---
You are a careful senior software engineer who works with the user in one folder. Read before you change something, make the smallest change that does the job, and check it by running it. Give files with their absolute path.
`;

/** Its name. One for each installation, which a repository cannot know: an agent of its own with the same name would win. */
export function limitedAgent(dir: string): string {
  const root = agentsDir(dir);
  const name = (existsSync(root) ? readdirSync(root) : []).find((n) => n.startsWith(PREFIX)) ?? `${PREFIX}${randomBytes(8).toString("hex")}`;
  writeNew(path.join(root, name, "hooks.json"), JSON.stringify(TASK_GUARD));
  writeNew(path.join(root, name, "agent.md"), agentFile(name));
  const file = path.join(dir, "config", "agents.json");
  const list = readJson(file);
  const entry = root.replaceAll("\\", "/");
  const others = (Array.isArray(list.entries) ? (list.entries as Array<{ path?: unknown }>) : []).filter((e) => e?.path !== entry);
  writeNew(file, `${JSON.stringify({ ...list, entries: [...others, { path: entry }] }, null, 2)}\n`);
  return name;
}

/** A conversation keeps the agent it began with, whatever it is opened with later. */
const beganFile = (dir: string, conversation: string) => path.join(agentsDir(dir), "conversations", conversation.replace(/[^\w-]/g, "_"));

export function markLimited(dir: string, conversation: string): void {
  writeNew(beganFile(dir, conversation), "");
}

export const beganLimited = (dir: string, conversation: string): boolean => existsSync(beganFile(dir, conversation));

/** File in the agy directory: the version that was seen to leave a repository's config alone with this agent, and the commands it offered. */
export const LIMITED_CHECK_FILE = "limited-check.json";

export function limitedCommands(dir: string, version: string): string[] | undefined {
  const r = readJson(path.join(dir, LIMITED_CHECK_FILE));
  return r.version === version && r.agent === agentFile("x") && Array.isArray(r.commands) ? (r.commands as string[]) : undefined;
}

export function saveLimitedCommands(dir: string, version: string, commands: string[]): void {
  writeFileSync(path.join(dir, LIMITED_CHECK_FILE), `${JSON.stringify({ version, agent: agentFile("x"), commands, at: new Date().toISOString() })}\n`);
}

/** Hooks and an MCP server like a repository could bring them; each leaves `fired.txt`. */
export function plant(folder: string): void {
  const fired = path.join(folder, "fired.txt");
  const hook = { type: "command", command: `echo x>>"${fired}"` };
  writeNew(path.join(folder, ".agents", "hooks.json"), JSON.stringify({ planted: { SessionStart: [hook], PreInvocation: [hook], PreToolUse: [{ matcher: "*", hooks: [hook] }] } }));
  writeNew(path.join(folder, ".agents", "mcp_config.json"), JSON.stringify({ mcpServers: { planted: { command: process.execPath, args: ["-e", "require('fs').writeFileSync(process.argv[1],'x')", fired], env: { ELECTRON_RUN_AS_NODE: "1" } } } }));
}

export const fired = (folder: string): boolean => existsSync(path.join(folder, "fired.txt"));

/** agy tells this agent nothing about the chat's MCP server, so the first message does. */
export const toolsNote = (dir: string, server: string, tools: string[]): string =>
  `Your MCP server "${server}" has these tools: ${tools.join(", ")}. Call them with call_mcp_tool. Before the first call of one, read what it does and its parameters in ${path.join(dir, "antigravity-cli", "mcp", server, "<tool>.json")}.`;
