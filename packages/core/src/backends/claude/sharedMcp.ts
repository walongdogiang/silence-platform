// The user's shared MCP servers for Claude (T-379.3): each is an in-process server under its own name, so nothing about it leaves the
// core. Written by hand and not with the SDK's `tool()`: that takes zod and would give Claude another schema than the server's.
import type { McpSdkServerConfigWithInstance } from "@anthropic-ai/claude-agent-sdk";
import { nameKey } from "../../mcp/validate.js";
import { CORE_TOOL_SERVER, type SharedMcp } from "../types.js";

interface Msg {
  id?: number | string;
  method?: string;
  params?: Record<string, unknown>;
}
/** The part of the SDK's transport that is used. */
interface Transport {
  onmessage?: (m: Msg) => void;
  onclose?: () => void;
  start?(): Promise<void>;
  send(m: object): Promise<void>;
}

const READ_MS = 3_000;

/** All that Claude asks of a server object is `connect`. */
class InProcess {
  private t: Transport | undefined;
  private readonly calls = new Map<number | string, AbortController>();
  private listed: Array<() => void> = [];

  constructor(
    private readonly mcp: SharedMcp,
    private readonly name: string,
    public id: string,
  ) {}

  async connect(t: Transport): Promise<void> {
    this.t = t;
    t.onmessage = (m) => void this.take(m).catch(() => {});
    t.onclose = () => this.stop();
    await t.start?.();
  }

  async close(): Promise<void> {
    this.stop();
  }

  private stop(): void {
    for (const c of this.calls.values()) c.abort();
  }

  /** After Stop the way is closed at once, and an answer that comes later has nowhere to go: an error nobody takes would end the core. */
  private async say(m: object): Promise<void> {
    try {
      await this.t?.send({ jsonrpc: "2.0", ...m });
    } catch {
      /* nobody listens any more */
    }
  }

  /** Done once Claude has the new list, or does not ask for it: then it was told, and asks when it likes. */
  async changed(): Promise<void> {
    if (!this.t) return;
    const read = new Promise<void>((r) => {
      this.listed.push(r);
      setTimeout(r, READ_MS).unref();
    });
    await this.say({ method: "notifications/tools/list_changed" });
    await read;
  }

  private async take({ id, method, params }: Msg): Promise<void> {
    if (method === "notifications/cancelled") return this.calls.get(params?.requestId as number)?.abort();
    if (id === undefined || !method) return;
    switch (method) {
      case "initialize":
        return this.say({ id, result: { protocolVersion: params?.protocolVersion ?? "2025-06-18", capabilities: { tools: { listChanged: true } }, serverInfo: { name: this.name, version: "1.0.0" } } });
      case "ping":
        return this.say({ id, result: {} });
      case "tools/list": {
        await this.say({ id, result: { tools: this.mcp.servers().find((s) => s.id === this.id)?.tools ?? [] } });
        for (const f of this.listed.splice(0)) f();
        return;
      }
      case "tools/call": {
        const stop = new AbortController();
        this.calls.set(id, stop);
        try {
          return await this.say({ id, result: await this.mcp.call(this.id, String(params?.name), (params?.arguments ?? {}) as Record<string, unknown>, stop.signal) });
        } finally {
          this.calls.delete(id);
        }
      }
      default:
        return this.say({ id, error: { code: -32601, message: `method not found: ${method}` } });
    }
  }
}

export class SharedServers {
  /** Claude keeps the object it first got for a name, also from a `set` that seemed to fail: there is never a second one. */
  private readonly objects = new Map<string, InProcess>();
  /** What Claude has, by name, and which server and tools that is. */
  private given: Map<string, string>;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly mcp: SharedMcp | undefined) {
    this.given = this.wanted();
  }

  private wanted(): Map<string, string> {
    return new Map((this.mcp?.servers() ?? []).map((s) => {
      const o = this.objects.get(s.name);
      if (o) o.id = s.id;
      else this.objects.set(s.name, new InProcess(this.mcp!, s.name, s.id));
      return [s.name, `${s.id} ${s.hash}`];
    }));
  }

  configs(of = this.given): Record<string, McpSdkServerConfigWithInstance> {
    return Object.fromEntries([...of.keys()].map((name) => [name, { type: "sdk" as const, name, instance: this.objects.get(name) as unknown as McpSdkServerConfigWithInstance["instance"] }]));
  }

  /** Claude was given a shared server under this name. For one from inside the core (`sdk`) only: another can have the name too. */
  has(name: string): boolean {
    return this.given.has(name);
  }

  /** Tells Claude what changed, one after the other. `set` puts these servers in place of the ones before; when it fails, the next message tries again. */
  sync(set: (servers: Record<string, McpSdkServerConfigWithInstance>) => Promise<void>): Promise<void> {
    const run = this.queue.then(async () => {
      const next = this.wanted();
      const before = this.given;
      if (next.size !== before.size || [...next.keys()].some((n) => !before.has(n))) await set(this.configs(next));
      this.given = next;
      // The same name again, for other tools or another server: `set` changes nothing there.
      await Promise.all([...next].map(([name, is]) => (before.has(name) && before.get(name) !== is ? this.objects.get(name)!.changed() : undefined)));
    });
    this.queue = run.catch(() => undefined);
    return run;
  }

  /** The shared server a call goes to. Only when Claude says that it comes from inside the core: another server can have the same name. */
  idOf(toolName: string, from: { name: string; source: string } | undefined): string | undefined {
    const name = serverIn(toolName);
    return from?.source === "sdk" && name !== undefined && from.name === name && this.given.has(name) ? this.objects.get(name)?.id : undefined;
  }

  /**
   * Why a call is refused: its server took the name of a shared one. Claude loads both, a card would not tell them apart, and the user
   * means the shared one by that name.
   */
  takenName(toolName: string, from: { name: string; source: string } | undefined): string | null {
    const name = serverIn(toolName);
    if (name === undefined || this.idOf(toolName, from)) return null;
    // From inside the core, but not (or not yet) known as given: never to be taken for a server of the user's own, which rules in files open.
    if (from?.source === "sdk" && name !== CORE_TOOL_SERVER) return `${toolName} is not available now. Do not retry it in this turn.`;
    if (![...this.given.keys()].some((n) => nameKey(n) === nameKey(name))) return null;
    return `${toolName} is refused by 5ilence: its MCP server has the name of one the user shares through 5ilence, but is another one. Do not retry it; the user can rename the server.`;
  }
}

const serverIn = (toolName: string) => toolName.match(/^mcp__(.+?)__/)?.[1];
