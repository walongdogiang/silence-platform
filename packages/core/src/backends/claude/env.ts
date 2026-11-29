// Environment for the Claude Code process: the whole environment, like a terminal, minus two kinds of
// variables (ADR 0004 Decision 6, docs/adapters/claude-sdk.md → "Cấu hình như terminal"):
// - credential/provider switches: any of them would silently replace the Pro login;
// - variables a host app (Claude desktop, an IDE, Electron) sets for its own child sessions: inherited,
//   they leak the host's tools (Artifact…, messaging) and behaviour flags into the 5ilence session.
//   Seen in Claude desktop 2026-11-28: CLAUDECODE, ~30 CLAUDE_CODE_*, CLAUDE_AGENT_SDK_*, CLAUDE_PID,
//   CLAUDE_EFFORT, CLAUDE_PREVIEW_*, MCP_*. They are dropped by prefix, so new ones are covered too.

/** Variables that switch Claude Code to another credential or provider; never passed. */
export const AUTH_VARS = [
  "ANTHROPIC_API_KEY",
  "ANTHROPIC_AUTH_TOKEN",
  "CLAUDE_CODE_OAUTH_TOKEN",
  "CLAUDE_CODE_USE_BEDROCK",
  "CLAUDE_CODE_USE_VERTEX",
  "CLAUDE_CODE_USE_FOUNDRY",
  "CLAUDE_CODE_USE_ANTHROPIC_AWS",
  "ANTHROPIC_BASE_URL",
];

/** Prefixes of variables a host app sets for its own child sessions. */
export const HOST_PREFIXES = ["CLAUDE_CODE_", "CLAUDE_AGENT_SDK_", "CLAUDE_PREVIEW_", "ELECTRON_", "MCP_"];

/** Single host-app variables. */
export const HOST_VARS = ["CLAUDECODE", "CLAUDE_PID", "CLAUDE_EFFORT"];

/** Host-prefixed variables a user sets for Claude in a terminal too: kept. */
export const USER_VARS = ["CLAUDE_CODE_GIT_BASH_PATH", "CLAUDE_CONFIG_DIR", "CLAUDE_CODE_MAX_OUTPUT_TOKENS"];

/** Whether `name` is passed to Claude Code. Windows names are case-insensitive. */
export function keepVar(name: string): boolean {
  const k = name.toUpperCase();
  if (AUTH_VARS.includes(k)) return false;
  if (USER_VARS.includes(k)) return true;
  return !HOST_VARS.includes(k) && !HOST_PREFIXES.some((p) => k.startsWith(p));
}

export function claudeEnv(from: NodeJS.ProcessEnv = process.env, extra: Record<string, string> = {}): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(from)) if (v !== undefined && keepVar(k)) out[k] = v;
  for (const [k, v] of Object.entries(extra)) if (!AUTH_VARS.includes(k.toUpperCase())) out[k] = v;
  return out;
}

/** `apiKeySource` of a Pro/Max login (spike 2026-11-19). Anything else means another credential is in use. */
export const SUBSCRIPTION_KEY_SOURCE = "none";
