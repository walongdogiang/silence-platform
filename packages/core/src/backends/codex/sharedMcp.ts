// The user's shared MCP servers for Codex (T-379.3). It starts one small bridge for each, which leads back into the core over a local
// pipe and knows neither where the server is nor its keys. Codex mixes a server with another one of the same name in the user's
// config.toml, so each has a name of its own in every chat; the user, rules and logs only ever get the real one.
import { createHash } from "node:crypto";
import { BRIDGE, LocalPipe } from "../shared/pipe.js";
import type { SharedMcp, SharedMcpServer } from "../types.js";

type Item = Record<string, unknown>;

const hex = (text: string, n: number) => createHash("sha256").update(text).digest("hex").slice(0, n);
/** Tells a name made here from one a user gave to a server of their own. */
const sign = (name: string) => hex(`silence-codex-mcp-name:${name}`, 4);

/** The same each time the chat is opened, so that the conversation goes on with the names it knows. */
export function aliasOf(sessionId: string, s: { id: string; name: string }): string {
  const name = `${s.name}-5i${hex(`silence-codex-mcp:${sessionId}:${s.id}`, 8)}`;
  return name + sign(name);
}

/** For what is only shown, of a thread read from outside of its chat. Whose call it is goes by `SharedServers.of`. */
export function withoutAlias(item: Item): Item {
  const m = item.type === "mcpToolCall" && typeof item.server === "string" ? /^((.+)-5i[0-9a-f]{8})([0-9a-f]{4})$/.exec(item.server) : null;
  return m && sign(m[1]!) === m[3] ? { ...item, server: m[2] } : item;
}

/** The core gives a call 300 s, after up to 150 s to reach the server and look at its tools. */
const CALL_SEC = 480;
const START_SEC = 30;

const keyOf = (servers: SharedMcpServer[]) => JSON.stringify(servers.map((s) => [s.id, s.name, s.hash]));

export class SharedServers {
  private readonly byAlias = new Map<string, { id: string; name: string }>();
  private readonly given: string;
  private pipe: LocalPipe | undefined;
  readonly config: Record<string, unknown> = {};

  private constructor(
    private readonly mcp: SharedMcp | undefined,
    private readonly servers: SharedMcpServer[],
  ) {
    this.given = keyOf(servers);
  }

  /** Without them when the pipe cannot be made: the chat opens as before. */
  static async open(mcp: SharedMcp | undefined, sessionId: string): Promise<SharedServers> {
    const s = new SharedServers(mcp, mcp?.servers() ?? []);
    if (!mcp || !s.servers.length) return s;
    const pipe = new LocalPipe("mcp");
    try {
      await pipe.listen();
    } catch (e) {
      console.warn(`[core] no shared MCP servers for Codex: ${e instanceof Error ? e.message : String(e)}`);
      return s;
    }
    s.pipe = pipe;
    for (const server of s.servers) {
      const alias = aliasOf(sessionId, server);
      const token = pipe.add({ list: () => server.tools, call: (tool, args, signal) => mcp.call(server.id, tool, args, signal) });
      s.byAlias.set(alias, { id: server.id, name: server.name });
      s.config[`mcp_servers.${alias}`] = { command: process.execPath, args: [BRIDGE], env: pipe.env(token), default_tools_approval_mode: "prompt", tool_timeout_sec: CALL_SEC, startup_timeout_sec: START_SEC };
    }
    return s;
  }

  /** The shared server that Codex calls `server`. */
  of(server: string): { id: string; name: string } | undefined {
    return this.byAlias.get(server);
  }

  /** An item as the user is shown it. */
  shown(item: Item): Item {
    const s = item.type === "mcpToolCall" ? this.of(String(item.server)) : undefined;
    return s ? { ...item, server: s.name } : item;
  }

  /** The user has others by now. */
  changed(): boolean {
    return this.mcp !== undefined && keyOf(this.mcp.servers()) !== this.given;
  }

  close(): void {
    this.pipe?.close();
    this.pipe = undefined;
  }
}
