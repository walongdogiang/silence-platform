// The shared MCP servers in one chat (T-379.3). An AI reaches them by a way of its own (Claude: inside the core, Codex: over a bridge),
// and that way alone runs nothing: a call needs a ticket, which `SessionManager.decide` leaves for exactly this server, tool and
// arguments, once. Spec: docs/adapters/shared-mcp.md.
import { createHash } from "node:crypto";
import type { Decision, SharedMcp, SharedMcpResult, SharedMcpServer, ToolCall } from "../backends/types.js";
import type { McpServers, UsableServer } from "./servers.js";
import { canonical } from "./tools.js";
import { McpError } from "./types.js";

/** Of a call that was allowed and never came. Longer than a call before it in line may take. */
const TICKET_MS = 600_000;

const NOT_HERE = "5ilence's shared MCP servers cannot be used here. Do not retry it.";
const changed = (name: string) => `the MCP server ${name} was changed or turned off in 5ilence. Do not retry it in this turn.`;
export const MCP_STOPPED = "the user stopped the turn. Do not continue.";

interface Ticket {
  key: string;
  callId: string;
  revision: number;
  args: Record<string, unknown>;
  until: number;
}

/** What ran, for the audit and the taint of the chat. */
export interface McpRun {
  id: string;
  name: string;
  tool: string;
  revision: number;
  callId: string;
}

const keyOf = (id: string, tool: string, args: Record<string, unknown>) => createHash("sha256").update(`${id}\n${tool}\n${canonical(args)}`).digest("hex");
const failed = (text: string): SharedMcpResult => ({ content: [{ type: "text", text }], isError: true });

/** What an AI can read of an answer. It cannot fetch a resource through the core, so of one it gets the text or the name. */
function readable(content: Array<Record<string, unknown>>): Array<Record<string, unknown>> {
  return content.map((c) => {
    if (c.type !== "resource" && c.type !== "resource_link") return c;
    const r = (c.type === "resource" ? c.resource : c) as { text?: unknown; uri?: unknown; name?: unknown } | null | undefined;
    if (typeof r?.text === "string") return { type: "text", text: r.text };
    return { type: "text", text: `[resource ${[r?.name, r?.uri].filter((v) => typeof v === "string").join(" ") || "without a name"}: 5ilence cannot open it]` };
  });
}

/** One call from before its card to its ticket. */
export class AskedMcp {
  constructor(
    private readonly chat: ChatMcp,
    private readonly server: UsableServer | undefined,
    private readonly call: ToolCall,
    private readonly stops: number,
  ) {}

  /** Why it cannot run, whatever the rules say. Asked again once the user answered: the card was about the server as it was then. */
  refusal(): string | undefined {
    return this.server && this.chat.has(this.server, this.call.mcp!.tool) ? undefined : changed(this.call.mcp!.server);
  }

  granted(dir: string): boolean {
    return this.server !== undefined && this.chat.all.granted(this.server.id, this.call.mcp!.tool, dir);
  }

  /** "Always allow". Fails when the server is another one by now, or the list cannot be written. */
  async grant(dir: string): Promise<void> {
    if (!this.server) throw new McpError("stale", "there is no such MCP server");
    await this.chat.all.grant(this.server.id, this.server.revision, this.call.mcp!.tool, dir);
  }

  /** The last step of `decide`: nothing may be awaited between this and its answer. */
  settle(d: Decision): Decision {
    const { server, call } = this;
    const key = keyOf(call.mcp!.shared!, call.mcp!.tool, call.raw.input);
    if (d.action !== "allow") {
      // Which of two same calls is refused cannot be told apart later.
      this.chat.refuse(key, d.action === "deny" ? d.reason : "5ilence could not apply this call as asked");
      return d;
    }
    if (this.stops !== this.chat.stops) return { action: "deny", reason: MCP_STOPPED, interrupt: true };
    const no = this.refusal();
    if (no || !server) return { action: "deny", reason: no ?? NOT_HERE };
    this.chat.leave({ key, callId: call.callId, revision: server.revision, args: structuredClone(call.raw.input), until: Date.now() + TICKET_MS });
    return d;
  }
}

/** For one start of one AI: what it was allowed ends with it. */
export class ChatMcp {
  /** All an adapter gets. Not this object: the keys are to be found behind it, and options get written to logs. */
  readonly ai: SharedMcp = { servers: () => this.servers(), call: (id, tool, args, signal) => this.call(id, tool, args, signal) };
  /** Goes up with every stop: an answer that comes after one leaves no ticket. */
  stops = 0;
  private closed = false;
  private tickets: Ticket[] = [];
  /** Tickets that were used, until the call they were left for ended. */
  private used: Ticket[] = [];
  /** Why the last refusal of a call was, for a call without a ticket. */
  private readonly refused = new Map<string, string>();
  private readonly running = new Set<AbortController>();

  /** `onRun`: a call begins. When it fails, the call does not run. */
  constructor(
    readonly all: McpServers,
    private readonly onRun: (run: McpRun) => Promise<void>,
  ) {}

  servers(): SharedMcpServer[] {
    return this.closed ? [] : this.all.usable();
  }

  /** The server is still the one it was, and has the tool. */
  has(server: UsableServer, tool: string): boolean {
    return !this.closed && this.all.usable().some((s) => s.id === server.id && s.revision === server.revision && s.tools.some((t) => t.name === tool));
  }

  /** At the start of `decide`, for a call with `mcp.shared`. */
  ask(call: ToolCall): AskedMcp {
    // Under the name it has now, which rules and the card go by.
    const server = this.closed ? undefined : this.all.usable().find((s) => s.id === call.mcp?.shared && s.name === call.mcp.server);
    return new AskedMcp(this, server, call, this.stops);
  }

  leave(t: Ticket): void {
    this.tickets = [...this.tickets.filter((o) => o.until > Date.now()), t];
    this.refused.delete(t.key);
  }

  refuse(key: string, reason: string): void {
    this.tickets = this.tickets.filter((t) => t.key !== key);
    if (this.refused.size > 200) this.refused.clear();
    this.refused.set(key, reason);
  }

  /** The AI is done with this call: a ticket it did not use is of no use to anybody else. */
  ended(callId: string): void {
    this.used = this.used.filter((t) => t.callId !== callId);
    const mine = this.tickets.find((t) => t.callId === callId);
    if (!mine) return;
    // It ran on the ticket of a same call, which gets this one for it.
    const other = this.used.find((t) => t.key === mine.key);
    if (other) {
      mine.callId = other.callId;
      this.used = this.used.filter((t) => t !== other);
    } else this.tickets = this.tickets.filter((t) => t !== mine);
  }

  /** The user stopped, or the conversation was cut: what was allowed and did not run yet will not, what runs is taken back. */
  stop(): void {
    this.stops++;
    this.tickets = [];
    this.used = [];
    this.refused.clear();
    for (const r of this.running) r.abort();
  }

  close(): void {
    this.closed = true;
    this.stop();
  }

  private take(key: string): Ticket | undefined {
    const i = this.tickets.findIndex((t) => t.key === key && t.until > Date.now());
    if (i < 0) return undefined;
    const [t] = this.tickets.splice(i, 1);
    this.used = [...this.used.filter((o) => o.until > Date.now()), t!];
    return t;
  }

  async call(id: string, tool: string, args: Record<string, unknown>, signal?: AbortSignal): Promise<SharedMcpResult> {
    const stop = new AbortController();
    try {
      const key = keyOf(id, tool, args);
      const t = this.take(key);
      if (!t) return failed(this.refused.has(key) ? `denied by 5ilence: ${this.refused.get(key)}` : `not approved by 5ilence: ${tool} with these arguments was not asked for`);
      this.running.add(stop);
      await this.onRun({ id, name: this.all.usable().find((s) => s.id === id)?.name ?? "?", tool, revision: t.revision, callId: t.callId });
      // The arguments that were judged, not those that came: the same by the key, but whoever sent these is not known.
      const r = await this.all.call(id, t.revision, tool, t.args, signal ? AbortSignal.any([signal, stop.signal]) : stop.signal);
      const out: SharedMcpResult = { content: readable(r.content), ...(r.isError ? { isError: true } : {}), ...(r.structured !== undefined ? { structuredContent: r.structured } : {}) };
      // Nested too deep to be sent: found out here, or the AI would wait for an answer for ever. Some more levels come around it on the way.
      JSON.stringify([[[[[[[[[[out]]]]]]]]]]);
      return out;
    } catch (e) {
      if (e instanceof McpError) return failed([e.message, e.detail].filter(Boolean).join("\n\n"));
      return failed("5ilence could not make this call.");
    } finally {
      this.running.delete(stop);
    }
  }
}
