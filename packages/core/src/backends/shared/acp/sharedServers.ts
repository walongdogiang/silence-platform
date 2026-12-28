// The user's shared MCP servers for an AI over ACP (T-379.4 agy, T-379.6 those the user added). It starts one small bridge for each, which
// leads back into the core over the pipe of the core tools and knows neither where the server is nor its keys. A server that the
// repository brings may win over one of the same name given with the session (seen on agy 1.6.4), so each gets a name that nobody can know
// before the AI has read the repository's own. The user, rules and logs only ever get the real one.
import { createHash, randomBytes } from "node:crypto";
import { BRIDGE } from "../pipe.js";
import type { SharedMcp, SharedMcpServer } from "../../types.js";
import { type CoreToolPipe, deniedText } from "./coreToolPipe.js";

export type SharedTool = SharedMcpServer["tools"][number];

/** An AI may leave out a tool, without a word, when its whole name has more than 64 characters. A name made here has up to 19. */
const MAX_TOOL = 64 - "mcp__".length - "__".length - 19;

/** A tool as the AI knows it. */
const toolName = (name: string) => (name.length <= MAX_TOOL ? name : `${name.slice(0, MAX_TOOL - 9)}_${createHash("sha256").update(name).digest("hex").slice(0, 8)}`);

const keyOf = (servers: SharedMcpServer[]) => JSON.stringify(servers.map((s) => [s.id, s.name, s.hash]));

/** A name nobody can know before the session it is made for. */
export const ownName = (name: string) => `${name.slice(0, 8)}-5i${randomBytes(4).toString("hex")}`;

/** A server for `mcpServers` of ACP. */
export const bridgeConfig = (name: string, env: Record<string, string>) => ({ name, command: process.execPath, args: [BRIDGE], env: Object.entries(env).map(([k, value]) => ({ name: k, value })) });

export interface SharedCall {
  id: string;
  server: string;
  tool: string;
  args: Record<string, unknown>;
}

export class SharedServers {
  /** By the name the AI knows it by. */
  private readonly given = new Map<string, { id: string; name: string; tools: Map<string, SharedTool> }>();
  /** What the AI has, and what it was given last. */
  private latest: string[] = [];
  private next: string[] = [];
  private key = keyOf([]);

  /** `core`: the server that has `core_wait`. `judge`: for an AI that may call without asking; else a ticket is there already. */
  constructor(
    private readonly mcp: SharedMcp,
    private readonly pipe: CoreToolPipe,
    private readonly core: string,
    private readonly judge?: (call: SharedCall, signal: AbortSignal) => Promise<string | undefined>,
  ) {}

  /** The arguments the server gets: without what the AI adds on its own. */
  protected ownArgs(_tool: SharedTool, args: Record<string, unknown>): Record<string, unknown> {
    return args;
  }

  /** The AI does not have the server of this name any more. */
  protected gone(_name: string): void {}

  /**
   * For `mcpServers` of a session that is opened or loaded now. Always under new names: a name that was used before may be known to the
   * repository by now, and agy keeps to the old tools of a server whose name it knows.
   */
  configs(): unknown[] {
    const servers = this.mcp.servers();
    this.key = keyOf(servers);
    this.next = [];
    return servers.map((s) => {
      const name = ownName(s.name);
      const tools = new Map(s.tools.map((t) => [toolName(t.name), t]));
      this.given.set(name, { id: s.id, name: s.name, tools });
      this.next.push(name);
      const env = this.pipe.serve({
        list: () => [...tools].map(([as, t]) => ({ ...t, name: as, description: `[MCP server ${s.name}] ${t.description ?? ""}`.trim() })), // all that tells two servers with the same beginning apart
        call: (as, args, signal) => {
          const t = tools.get(as);
          return this.pipe.park(this.run({ id: s.id, server: s.name, tool: t?.name ?? as, args: t ? this.ownArgs(t, args) : args }, signal), this.core);
        },
      });
      return bridgeConfig(name, env);
    });
  }

  private async run(call: SharedCall, signal: AbortSignal): Promise<object> {
    const no = await this.judge?.(call, signal);
    // Nothing may be awaited from here on: a same call that is refused takes the ticket of this one.
    return no === undefined ? this.mcp.call(call.id, call.tool, call.args, signal) : { content: [{ type: "text", text: deniedText(no) }], isError: true };
  }

  /** The AI took the last `configs`: those before are gone from it. */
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

  /** The shared tool behind a call of the AI; undefined when there is none, or the arguments are not some. */
  call(server: string, tool: string, args: unknown): SharedCall | undefined {
    const s = this.given.get(server);
    const t = s?.tools.get(tool);
    if (!s || !t || typeof args !== "object" || args === null || Array.isArray(args)) return undefined;
    return { id: s.id, server: s.name, tool: t.name, args: this.ownArgs(t, args as Record<string, unknown>) };
  }

  hasTool(server: string, tool: string): boolean {
    return this.given.get(server)?.tools.has(tool) === true;
  }

  /** Server and tools as the AI has them now. */
  names(): Array<[server: string, tools: string[]]> {
    return this.latest.filter((n) => this.given.has(n)).map((n) => [n, [...this.given.get(n)!.tools.keys()]]);
  }

  close(): void {
    for (const name of this.given.keys()) this.forget(name);
    this.latest = [];
  }

  private forget(name: string): void {
    this.given.delete(name);
    this.gone(name);
  }
}
