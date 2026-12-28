// Core tools for agy (T-152.5). agy only talks MCP to servers it starts itself, so it starts a small
// stdio bridge (`packages/core/bridge/agy-mcp-bridge.mjs`) that forwards to this server over a named
// pipe (Windows) or a Unix socket in a private temp folder — never a network port (docs/threat-model.md).
//
// The decision happens earlier, when agy asks `session/request_permission` (the adapter calls
// `decide` and leaves a ticket here). A call from the bridge runs only against a matching ticket, once:
// a missing token, a missing ticket or other arguments run nothing. A refused call answers with the
// reason, so the model reads it in its turn (as on Claude and Codex) instead of agy ending the turn.
//
// An AI over ACP that nobody checked one by one may call without asking (Codex does, T-367.1). For those the
// adapter gives a `judge`: each call is judged when it comes, and there are no tickets (T-367.9).
//
// agy cancels an MCP call after ~180 s (measured on 1.5.25; MCP progress does not extend it). A call
// still running after `waitMs` is parked: the answer says so, and `core_wait {id}` waits again.
import { randomBytes } from "node:crypto";
import { coreToolSchema } from "../coreToolSchema.js";
import { LocalPipe, type PipeTools } from "../pipe.js";
import type { CoreTool, CoreToolImage } from "../../types.js";

/** Tool agy calls to keep waiting for a parked call. Runs nothing new, so it is not judged again. */
export const WAIT_TOOL = "core_wait";

/** Under agy's ~180 s MCP deadline, with room for the round trip. */
export const DEFAULT_WAIT_MS = 150_000;

/** Images (a browser screenshot, T-152.4) ride along to the bridge, also through a parked call. */
type Result = { text: string; isError?: boolean; images?: CoreToolImage[] };
/**
 * What the core decided since the last prompt for one tool with the same arguments. Nothing in a bridge call says which
 * permission request it belongs to, so identical calls share one entry.
 */
interface Tickets {
  /** Approved arguments not used yet: each runs one call. */
  approved: Array<Record<string, unknown>>;
  /** Why the last refusal was, for a call without an approval. */
  denied?: string;
}

const WAIT_DEF = {
  name: WAIT_TOOL,
  description: "Wait for a 5ilence tool call that is still running (its answer gave the id). Call it again while it says still running.",
  inputSchema: { type: "object", properties: { id: { type: "string", description: "The id from the still-running answer." } }, required: ["id"] },
};

/** Only the parameters the tool declares (agy adds its own keys, e.g. `toolSummary`). */
function declared(tool: CoreTool, args: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(tool.params).sort()) if (args[k] !== undefined) out[k] = args[k];
  return out;
}

const keyOf = (name: string, args: Record<string, unknown>) => `${name}\n${JSON.stringify(args)}`;

/** The core's answer to a call that came: why it does not run, or nothing. Told of `core_wait` too, which runs nothing. */
export type PipeJudge = (name: string, args: Record<string, unknown>, signal: AbortSignal) => Promise<string | undefined>;

export const deniedText = (why: string) => `denied by 5ilence: ${why}`;

export class CoreToolPipe {
  private readonly pipe = new LocalPipe("agy");
  readonly token = this.pipe.add({ list: () => this.list(), call: (tool, args, signal) => this.call(tool, args, signal) });
  private readonly tickets = new Map<string, Tickets>();
  private readonly parked = new Map<string, Promise<object>>();

  constructor(
    private readonly tools: CoreTool[],
    private readonly waitMs = DEFAULT_WAIT_MS,
    private readonly judge?: PipeJudge,
  ) {}

  get path(): string {
    return this.pipe.path;
  }

  /** The variables its bridge is started with. */
  get env(): Record<string, string> {
    return this.pipe.env(this.token);
  }

  /** Lets the bridge of another server in by the same pipe; the variables to start it with. */
  serve(tools: PipeTools): Record<string, string> {
    return this.pipe.env(this.pipe.add(tools));
  }

  /** What a call of another server gives, or the word to ask for it with `core_wait` of the server `core`. */
  park(run: Promise<object>, core: string): Promise<object> {
    return this.waitFor(randomBytes(6).toString("hex"), run, ` of the MCP server ${core}`);
  }

  has(name: string): boolean {
    return name === WAIT_TOOL || this.tools.some((t) => t.name === name);
  }

  listen(): Promise<string> {
    return this.pipe.listen();
  }

  /**
   * The core's decision for one call agy asked to run (`args` as agy sent them). A refusal takes back every
   * unused approval of the same call: agy may never have made the call approved before, and that approval must
   * not run the one just refused (T-263). Identical calls in flight are then refused too: they cannot be told apart.
   */
  ticket(name: string, args: Record<string, unknown>, decision: { allow: true } | { allow: false; reason: string }): void {
    const tool = this.tools.find((t) => t.name === name);
    if (!tool) return;
    const a = declared(tool, args);
    const k = keyOf(name, a);
    const t = this.tickets.get(k) ?? { approved: [] };
    if (decision.allow) t.approved.push(a);
    else {
      t.approved = [];
      t.denied = decision.reason;
    }
    this.tickets.set(k, t);
  }

  /** Forget unused tickets (agy gets a new prompt: the calls they were for are over). */
  dropTickets(): void {
    this.tickets.clear();
  }

  /** Forget unused tickets and parked calls (end of turn). A parked call keeps running to its end. */
  clear(): void {
    this.dropTickets();
    this.parked.clear();
  }

  close(): void {
    this.clear();
    this.pipe.close();
  }

  /** Tool list for the bridge's `tools/list`. */
  list(): Array<{ name: string; description: string; inputSchema: Record<string, unknown> }> {
    // No `additionalProperties: false`: agy adds its own `toolSummary` to every MCP call's arguments.
    return [...this.tools.map((t) => ({ name: t.name, description: t.description, inputSchema: { ...coreToolSchema(t), additionalProperties: true } })), WAIT_DEF];
  }

  /** One `tools/call` from the bridge. */
  async call(name: string, rawArgs: Record<string, unknown>, signal = new AbortController().signal): Promise<Result> {
    if (name === WAIT_TOOL) {
      const no = await this.judge?.(name, rawArgs, signal);
      if (no !== undefined) return { text: deniedText(no), isError: true };
      const id = typeof rawArgs.id === "string" ? rawArgs.id : "";
      const p = this.parked.get(id);
      if (!p) return { text: `no running 5ilence call with id ${JSON.stringify(id)} (it finished and was read, or the turn ended)`, isError: true };
      return (await this.waitFor(id, p)) as Result;
    }
    const tool = this.tools.find((t) => t.name === name);
    if (!tool) return { text: `unknown tool ${name}`, isError: true };
    return this.waitFor(randomBytes(6).toString("hex"), this.judge ? this.judged(tool, declared(tool, rawArgs), signal) : this.approved(tool, declared(tool, rawArgs)));
  }

  /** Runs what was judged: the arguments the tool declares, and no others. */
  private async judged(tool: CoreTool, args: Record<string, unknown>, signal: AbortSignal): Promise<Result> {
    const no = await this.judge!(tool.name, args, signal);
    return no === undefined ? this.run(tool, args) : { text: deniedText(no), isError: true };
  }

  private async approved(tool: CoreTool, asked: Record<string, unknown>): Promise<Result> {
    const t = this.tickets.get(keyOf(tool.name, asked));
    const args = t?.approved.shift();
    if (!args) return { text: t?.denied !== undefined ? deniedText(t.denied) : `not approved by 5ilence: ${tool.name} with these arguments was not asked for`, isError: true };
    return this.run(tool, args);
  }

  private async run(tool: CoreTool, args: Record<string, unknown>): Promise<Result> {
    try {
      const r = await tool.run(args);
      return { text: r.text, ...(r.isError ? { isError: true } : {}), ...(r.images?.length ? { images: r.images } : {}) };
    } catch (e) {
      return { text: `${tool.name} failed: ${e instanceof Error ? e.message : String(e)}`, isError: true };
    }
  }

  private async waitFor<T extends object>(id: string, p: Promise<T>, of = ""): Promise<T | Result> {
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<null>((resolve) => (timer = setTimeout(() => resolve(null), this.waitMs)));
    const r = await Promise.race([p, late]);
    clearTimeout(timer);
    if (r) {
      this.parked.delete(id);
      return r;
    }
    this.parked.set(id, p);
    return { text: `still running (id ${id}). Call ${WAIT_TOOL}${of} with {"id":"${id}"} to wait for its result; do not call the tool again.` };
  }
}
