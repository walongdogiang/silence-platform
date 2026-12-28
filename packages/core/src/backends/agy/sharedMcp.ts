// The user's shared MCP servers for agy (T-379.4). It starts one small bridge for each, which leads back into the core over the pipe of
// the core tools and knows neither where the server is nor its keys. A server that the repository brings wins over one of the same name
// given with the session (seen on 1.6.4), so each gets a name that nobody can know before agy has read the repository's own. The user,
// rules and logs only ever get the real one.
import { createHash, randomBytes } from "node:crypto";
import { rmSync } from "node:fs";
import path from "node:path";
import { type CoreToolPipe } from "../shared/acp/coreToolPipe.js";
import { BRIDGE } from "../shared/pipe.js";
import type { SharedMcp, SharedMcpServer } from "../types.js";

type Tool = SharedMcpServer["tools"][number];

/** agy leaves out a tool, without a word, when `mcp_<server>_<tool>` has more than 64 characters. A name made here has up to 19. */
const MAX_TOOL = 64 - "mcp__".length - 19;

/** A tool as agy knows it. */
const toolName = (name: string) => (name.length <= MAX_TOOL ? name : `${name.slice(0, MAX_TOOL - 9)}_${createHash("sha256").update(name).digest("hex").slice(0, 8)}`);

/** agy's own key in the arguments: there when it asks, gone when it calls, unless the tool declares it. */
function ownArgs(tool: Tool, args: Record<string, unknown>): Record<string, unknown> {
  const { toolSummary, ...rest } = args;
  return toolSummary === undefined || Object.hasOwn((tool.inputSchema.properties ?? {}) as object, "toolSummary") ? args : rest;
}

const keyOf = (servers: SharedMcpServer[]) => JSON.stringify(servers.map((s) => [s.id, s.name, s.hash]));

export interface AgySharedCall {
  id: string;
  server: string;
  tool: string;
  args: Record<string, unknown>;
}

export class SharedServers {
  /** By the name agy knows it by. */
  private readonly given = new Map<string, { id: string; name: string; tools: Map<string, Tool> }>();
  /** What agy has, and what it was given last. */
  private latest: string[] = [];
  private next: string[] = [];
  private key = keyOf([]);

  /** `dir`: agy's folder. `core`: the server that has `core_wait`. */
  constructor(
    private readonly mcp: SharedMcp,
    private readonly pipe: CoreToolPipe,
    private readonly dir: string,
    private readonly core: string,
  ) {}

  /**
   * For `mcpServers` of a session that is opened or loaded now. Always under new names: a name that was used before may be known to the
   * repository by now, and agy keeps to the old tools of a server whose name it knows.
   */
  configs(): unknown[] {
    const servers = this.mcp.servers();
    this.key = keyOf(servers);
    this.next = [];
    return servers.map((s) => {
      const name = `${s.name.slice(0, 8)}-5i${randomBytes(4).toString("hex")}`;
      const tools = new Map(s.tools.map((t) => [toolName(t.name), t]));
      this.given.set(name, { id: s.id, name: s.name, tools });
      this.next.push(name);
      const env = this.pipe.serve({
        list: () => [...tools].map(([as, t]) => ({ ...t, name: as, description: `[MCP server ${s.name}] ${t.description ?? ""}`.trim() })), // all that tells two servers with the same beginning apart
        call: (as, args, signal) => {
          const t = tools.get(as);
          return this.pipe.park(this.mcp.call(s.id, t?.name ?? as, t ? ownArgs(t, args) : args, signal), this.core);
        },
      });
      return { name, command: process.execPath, args: [BRIDGE], env: Object.entries(env).map(([k, value]) => ({ name: k, value })) };
    });
  }

  /** agy took the last `configs`: those before are gone from it, and so are the descriptions of their tools. */
  taken(): void {
    this.latest = this.next;
    for (const name of this.given.keys()) if (!this.latest.includes(name)) this.forget(name);
  }

  /** The user has others by now. */
  changed(): boolean {
    return keyOf(this.mcp.servers()) !== this.key;
  }

  has(server: string): boolean {
    return this.given.has(server);
  }

  /** The shared tool behind a call of agy; undefined when there is none, or the arguments are not some. */
  call(server: string, tool: string, args: unknown): AgySharedCall | undefined {
    const s = this.given.get(server);
    const t = s?.tools.get(tool);
    if (!s || !t || typeof args !== "object" || args === null || Array.isArray(args)) return undefined;
    return { id: s.id, server: s.name, tool: t.name, args: ownArgs(t, args as Record<string, unknown>) };
  }

  hasTool(server: string, tool: string): boolean {
    return this.given.get(server)?.tools.has(tool) === true;
  }

  /** Server and tools as agy has them now. */
  names(): Array<[server: string, tools: string[]]> {
    return this.latest.filter((n) => this.given.has(n)).map((n) => [n, [...this.given.get(n)!.tools.keys()]]);
  }

  close(): void {
    for (const name of this.given.keys()) this.forget(name);
    this.latest = [];
  }

  private forget(name: string): void {
    this.given.delete(name);
    try {
      rmSync(path.join(this.dir, "antigravity-cli", "mcp", name), { recursive: true, force: true });
    } catch {
      /* agy still has it open: a few small files stay */
    }
  }
}
