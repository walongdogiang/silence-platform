// Any AI that speaks the Agent Client Protocol, from the command that starts it (T-367.5, docs/adapters/acp.md). One adapter for all of
// them, without a branch for the name of one: what an AI does its own way is read from what it sends.
//
// ACP leaves it to the AI whether it asks before it acts. So it runs in the one mode that was checked (`ais/check.ts`) and is stopped when it
// leaves it, every request goes to `hooks.decide`, and what it did without asking goes to `hooks.unasked`, which may turn it off.
//
// The tools of the core and the shared MCP servers (T-367.9, T-379.6) are the one thing it cannot run on its own: a call comes back into
// the core, is judged there, and only then runs. So it does not matter whether the AI asks before it.
import { secretArgs } from "../../risk/secretArgs.js";
import { UNREADABLE } from "../../permissions/rules.js";
import type { Unasked, UnaskedHow } from "../../permissions/unasked.js";
import { type AcpPermissionOption, type AcpPermissionOutcome, type AcpToolCall, CANCELLED, configIdOf, configOption, errorCode, initializeParams, ACP_PROTOCOL_VERSION, selectOption, takesImages, valuesOf } from "../shared/acp/protocol.js";
import { AcpSession, type AcpUpdate, errMsg } from "../shared/acp/session.js";
import { CoreToolPipe, WAIT_TOOL } from "../shared/acp/coreToolPipe.js";
import { bridgeConfig, ownName, SharedServers } from "../shared/acp/sharedServers.js";
import { RpcError } from "../shared/jsonRpc.js";
import type { Backend, BackendHooks, Capabilities, Effort, Mode, SessionHandle, StartOptions, ToolCall, UserMessage } from "../types.js";
import { canonical as sameKey } from "../../mcp/tools.js";
import { CannotResume, CliNotFoundError, CORE_TOOL_SERVER, LoginNeeded } from "../types.js";
import { type AcpProcess, badCommand, type FileStamp, findProgram, sameFiles, startProgram } from "./command.js";
import { canChange, hasReservedName, isReadable, merged, type OwnTool, ownCall, ownToolCall, result, row, sinceAllowed, takesAddress, toolCalls, type CallOf } from "./toolMap.js";

export interface AcpAi {
  /** `acp-<name>`, given by the core and never used again for another AI: saved rules carry it. */
  id: string;
  name: string;
  command: string;
  args: string[];
  /** The mode in which it was seen to ask; missing = it has no modes. */
  mode?: string;
}

export interface AcpBackendOptions {
  env?: NodeJS.ProcessEnv;
  /** Injected in tests (fake ACP server); defaults to starting `command`. */
  start?: (cwd: string) => AcpProcess | Promise<AcpProcess>;
  /** Every process it starts, before it is spoken to. */
  onProcess?: (p: AcpProcess) => void;
  /** Time to open a session, all of it (default 90 s). */
  openMs?: number;
  /** Time a stopped turn may take to end before its process is ended (default 10 s). */
  stopMs?: number;
  /** How long a call to a tool of the core may take before its answer is to be fetched with `core_wait` (default 50 s). */
  toolWaitMs?: number;
  /** What it was when it was checked (T-367.6). It does not start as anything else. */
  checked?: { files: FileStamp[]; version: string };
  /** It cannot be used until it is checked again: it did what it had to ask for (`breach`), or is not what was checked any more. */
  onOff?: (why: string, breach: boolean) => void;
  /** It reads files without asking: not for chats nobody watches. */
  readsUnasked?: true;
  /** It says that it has no tool for web pages (T-367.11): not for chats nobody watches, and the first page it opens without asking turns it off. */
  webUnchecked?: true;
  /** Each time more is known of a call: asked for, begun, ended, also one that failed (for the check). */
  onCall?: (t: AcpToolCall, calls: ToolCall[]) => void;
}

/** A mode the AI offers. */
export interface AcpMode {
  id: string;
  name: string;
}

export const ACP_CAPABILITIES: Capabilities = {
  interrupt: true,
  // A new session gets the whole chat instead.
  resume: false,
  fork: false,
  setMode: true,
  setModel: true,
  partialText: true,
  cost: "none",
  quotaEvents: false,
  decide: "callback",
  images: true, // each version says so when it opens: `refusesImages`
  externalSessions: false,
  planTool: false,
  sharedMcp: true,
};

const INIT_PARAMS = initializeParams({ name: "silence", title: "5ilence", version: "0.1.0" });
/** How often in a turn the reasons of refused calls go back to an AI that stops when it is refused something. */
const MAX_DENIED_CONTINUES = 3;
/** The common MCP library gives a call up after 60 s, and an AI may not say how long it waits. */
const TOOL_WAIT_MS = 50_000;
/** Of calls whose end an AI never tells, only so many are kept. */
const MAX_ARRIVED = 200;
const TURN_OVER = "the turn is over or was stopped, so nothing runs. Do not retry it.";
/** ACP's own code for "sign in first". */
const AUTH_REQUIRED = -32000;

const str = (v: unknown) => (typeof v === "string" ? v : "");

export class AcpBackend implements Backend {
  readonly info: Backend["info"];
  /** Set when the AI did something it had to ask for, or was taken out of 5ilence: nothing goes on with this object. */
  private blockedReason: string | undefined;
  private breached = false;

  constructor(
    readonly ai: AcpAi,
    readonly opts: AcpBackendOptions = {},
  ) {
    this.info = { id: ai.id, name: ai.name, version: "", capabilities: { ...ACP_CAPABILITIES, ...(opts.readsUnasked ? { readsUnasked: true } : {}), ...(opts.webUnchecked ? { webUnchecked: true } : {}) } };
  }

  async installed(): Promise<boolean> {
    return (await findProgram(this.ai.command, this.opts.env)) !== undefined;
  }

  get blocked(): string | undefined {
    return this.blockedReason;
  }

  block(reason: string): void {
    if (this.breached) return;
    this.breached = true;
    this.blockedReason ??= reason;
    this.opts.onOff?.(reason, true); // also of one that was replaced: it is the same AI
  }

  /** The user took it out, or another check gave another answer: its open chats end with the next thing they do. */
  retire(reason: string): void {
    this.blockedReason ??= reason;
  }

  /** The error for an AI that is not the one that was checked. */
  stale(what: string): Error {
    const why = `${this.ai.name} ${what}: check it again before you use it.`;
    this.opts.onOff?.(why, false);
    return new Error(why);
  }

  private async sameAsChecked(): Promise<void> {
    if (!this.opts.checked) return;
    const program = await this.program();
    if (!(await sameFiles(this.opts.checked.files, program, this.ai.args))) throw this.stale("is not the program that was checked");
  }

  private async program(): Promise<string> {
    const program = await findProgram(this.ai.command, this.opts.env);
    if (!program) throw new CliNotFoundError(`${this.ai.name} not found: there is no program \`${this.ai.command}\` in PATH.`);
    return program;
  }

  private async spawn(cwd: string): Promise<AcpProcess> {
    const p = await this.run(cwd);
    this.opts.onProcess?.(p);
    return p;
  }

  private async run(cwd: string): Promise<AcpProcess> {
    if (this.opts.start) return this.opts.start(cwd);
    if (badCommand(this.ai.command, this.ai.args)) throw new Error(`${this.ai.name} cannot be started with \`${this.ai.command}\`: in a repository that may run a program of the repository. Install the AI and use its own command.`);
    return startProgram(await this.program(), this.ai.args, cwd, this.opts.env ?? process.env);
  }

  /** Opens it without a message, whatever its mode: which version it is and which modes it has. */
  async inspect(cwd: string): Promise<{ version: string; modes: AcpMode[] }> {
    const chat = new AcpChat(this, await this.spawn(cwd), { sessionId: "", cwd, mode: "ask" }, { decide: async () => ({ action: "deny", reason: "nothing runs now" }), emit: () => {} });
    try {
      return await chat.inspect();
    } finally {
      await chat.close();
    }
  }

  async start(start: StartOptions, hooks: BackendHooks): Promise<SessionHandle> {
    if (this.blockedReason) throw new Error(this.blockedReason);
    if (start.resume) throw new CannotResume(`${this.ai.name} starts a new conversation each time`);
    // Nobody knows what it takes from a repository, so it cannot be told to leave that out (T-367.7).
    if (start.projectConfig === false) throw new Error(`${this.ai.name} cannot run without this repository's own configuration, which is not approved.`);
    await this.sameAsChecked();
    const chat = new AcpChat(this, await this.spawn(start.cwd), start, hooks);
    await chat.open();
    if (this.blockedReason) {
      await chat.close();
      throw new Error(this.blockedReason);
    }
    return chat;
  }
}

class AcpChat extends AcpSession {
  private images = false;
  private firstPrompt = true;
  /** Each call as far as it is known: a message carries only what changed. */
  private readonly calls = new Map<string, AcpToolCall>();
  /** A call as it stood when it was allowed. */
  private readonly allowed = new Map<string, AcpToolCall>();
  private readonly refused = new Set<string>();
  /** Calls whose cards are open. */
  private readonly judging = new Set<string>();
  /** The turn in which a call was last heard of: a new one may start its ids over. */
  private readonly seenIn = new Map<string, number>();
  /** The turn in which a call ended. */
  private readonly endedIn = new Map<string, number>();
  /** Ended calls that are known to have run, and were judged for it. */
  private readonly ran = new Set<string>();
  private turn = 0;
  /** How the mode is set: the config option of that category, or the older `modes`. */
  private modeOption = "";
  private hasModes = false;
  private currentMode = "";
  /** The adapter is changing settings: the mode may move until it is set again. It starts in one the adapter did not pick. */
  private setting = 1;
  private opened = false;
  /** How it lets the user sign in, in its own words. */
  private signIn: string[] = [];
  private stopTimer: NodeJS.Timeout | undefined;
  private readonly of: CallOf;
  /** The name of the core's own server in this session. */
  private readonly coreName = ownName(CORE_TOOL_SERVER);
  private shared: SharedServers | undefined;
  /** Calls that came to the core and of which the AI has not said yet that they ended. */
  private arrived: Array<{ tool: string; args: Record<string, unknown> }> = [];
  /** Calls to the core that were matched with one that came, by their id: when judged, and when ended. */
  private readonly judged = new Set<string>();
  private readonly matched = new Set<string>();
  private coreCalls = 0;

  constructor(
    private readonly backend: AcpBackend,
    private readonly program: AcpProcess,
    start: StartOptions,
    private readonly core: BackendHooks,
  ) {
    super(program.proc, { process: backend.ai.name, name: backend.ai.name }, start, core);
    this.of = { ai: backend.ai.id, cwd: start.cwd, own: (server, tool, args) => this.own(server, tool, args) };
  }

  // ---- opening ---------------------------------------------------------------------------------

  open(): Promise<void> {
    return this.inTime(this.handshake());
  }

  async inspect(): Promise<{ version: string; modes: AcpMode[] }> {
    const { version, modes } = await this.inTime(this.hello());
    return { version, modes };
  }

  /** Ends the process when `opening` fails or takes too long, and says so when the AI only wants the user to sign in. */
  private async inTime<T>(opening: Promise<T>): Promise<T> {
    const { name } = this.backend.ai;
    const ms = this.backend.opts.openMs ?? 90_000;
    let timer: NodeJS.Timeout | undefined;
    opening.catch(() => {}); // it fails once more when the process is ended below
    try {
      return await Promise.race([opening, new Promise<never>((_, no) => (timer = setTimeout(() => no(new Error(`${name} did not open a session in ${Math.round(ms / 1000)} s`)), ms)))]);
    } catch (e) {
      await this.close();
      const msg = errMsg(e);
      if (e instanceof RpcError && this.wantsLogin(e.code, msg)) throw new LoginNeeded(msg, `${name} is not signed in: sign in with its own command in a terminal${this.signIn.length ? ` (it offers: ${this.signIn.join(", ")})` : ""}, then try again.`);
      throw e instanceof Error ? e : new Error(msg);
    } finally {
      clearTimeout(timer);
    }
  }

  private wantsLogin(code: number, msg: string): boolean {
    const about = errorCode(msg);
    // An AI that lists ways to sign in may word it as it likes. Only while there is no session: the code is also the one for any error.
    if (code === AUTH_REQUIRED && !this.sessionId && this.signIn.length && about === "internal") return true;
    return (code === AUTH_REQUIRED || /\bauth/i.test(msg)) && about === "auth_required";
  }

  /** `initialize` and a session: what the AI is, and the modes it can be put in. */
  private async hello(servers = async (): Promise<unknown[]> => []): Promise<{ version: string; modes: AcpMode[]; res: Record<string, unknown> | undefined }> {
    const { ai, opts } = this.backend;
    const init = await this.rpc.request<Record<string, unknown>>("initialize", INIT_PARAMS);
    if (init?.protocolVersion !== ACP_PROTOCOL_VERSION) throw new Error(`${ai.name} speaks version ${String(init?.protocolVersion)} of the Agent Client Protocol, 5ilence version ${ACP_PROTOCOL_VERSION}.`);
    this.signIn = (Array.isArray(init.authMethods) ? init.authMethods : []).map((m: { name?: unknown; id?: unknown }) => (str(m?.name) || str(m?.id)).replace(/[^\p{L}\p{N} .,()'-]/gu, " ").trim().slice(0, 60)).filter(Boolean).slice(0, 5);
    const version = str((init.agentInfo as Record<string, unknown> | undefined)?.version);
    if (opts.checked && opts.checked.version !== version) throw this.backend.stale(`is version ${version || "?"} now, and was checked as ${opts.checked.version || "?"}`);
    this.images = takesImages(init);
    const res = await this.sessionWith(await servers());
    if (!this.sessionId) throw new Error(`${ai.name} opened no session.`);
    this.modeOption = configIdOf(res, "mode");
    const { availableModes, currentModeId } = (res?.modes ?? {}) as { availableModes?: Array<{ id?: unknown; name?: unknown }>; currentModeId?: unknown };
    const older = [...(Array.isArray(availableModes) ? availableModes : []), ...(currentModeId === undefined ? [] : [{ id: currentModeId }])];
    this.hasModes = older.some((m) => m?.id === ai.mode);
    const all = this.modeOption ? valuesOf(configOption(res, this.modeOption)).map((o) => ({ id: o.value, name: o.name })) : older;
    const modes = new Map<string, AcpMode>();
    for (const m of all) if (str(m?.id) && !modes.has(str(m.id))) modes.set(str(m.id), { id: str(m.id), name: str(m.name) || str(m.id) });
    return { version, modes: [...modes.values()], res };
  }

  private async handshake(): Promise<void> {
    const { ai } = this.backend;
    const { version, modes, res } = await this.hello(() => this.openServers());
    this.readConfig(res, { model: configIdOf(res, "model"), effort: configIdOf(res, "thought_level") }, this.images);
    if (ai.mode === undefined ? modes.length > 0 : !modes.some((m) => m.id === ai.mode)) throw this.backend.stale(`no longer has the modes it was checked with${ai.mode === undefined ? "" : ` ("${ai.mode}" is gone)`}`);
    await this.setModel(this.start.model, this.start.effort);
    this.model = this.start.model ?? str(configOption(res, configIdOf(res, "model"))?.currentValue) ?? "";
    this.setting--;
    this.opened = true;
    this.emit({ type: "ready", backendSessionId: this.sessionId, model: this.model || ai.name, tools: [], backendVersion: version, auth: { source: ai.id } });
  }

  // ---- the tools of the core ----------------------------------------------------------------------

  /** Without them when the pipe cannot be made: the chat opens all the same. */
  private async openServers(): Promise<unknown[]> {
    const { coreTools: tools = [], mcp } = this.start;
    if (!tools.length && !mcp) return [];
    const pipe = new CoreToolPipe(tools, this.backend.opts.toolWaitMs ?? TOOL_WAIT_MS, (name, args, signal) => this.mayRun({ core: name }, args, signal));
    try {
      await pipe.listen();
    } catch (e) {
      console.warn(`[core] no tools of the core for ${this.backend.ai.name}: ${errMsg(e)}`);
      return [];
    }
    if (this.closed) {
      pipe.close();
      return [];
    }
    this.pipe = pipe;
    this.shared = mcp && new SharedServers(mcp, pipe, this.coreName, (call, signal) => this.mayRun({ shared: call }, call.args, signal));
    return [bridgeConfig(this.coreName, pipe.env), ...(this.shared?.configs() ?? [])];
  }

  /** Every AI must take servers, by the protocol. One that does not was seen without them when it was checked, and works without them. */
  private async sessionWith(mcpServers: unknown[]): Promise<Record<string, unknown> | undefined> {
    const params = { cwd: this.start.cwd, mcpServers };
    try {
      return await this.newSession(params);
    } catch (e) {
      if (!mcpServers.length || this.closed || !(e instanceof RpcError) || this.wantsLogin(e.code, errMsg(e))) throw e;
      console.warn(`[core] ${this.backend.ai.name} opens no session with the tools of the core, so it gets none: ${errMsg(e)}`);
      this.pipe?.close();
      this.pipe = undefined;
      this.shared = undefined;
      return this.newSession({ ...params, mcpServers: [] });
    }
  }

  private own(server: string, tool: string, args: Record<string, unknown>): OwnTool | undefined {
    if (server === this.coreName) return this.pipe?.has(tool) ? { core: tool } : undefined;
    const shared = this.shared?.call(server, tool, args);
    return shared && { shared };
  }

  /**
   * The one place where a call to a tool of the core is judged: when it comes, with the arguments it runs with. An AI that asked before got
   * a yes without a card, one that does not ask gets no further than this. Also for whoever else found the way in.
   */
  private async mayRun(own: OwnTool, args: Record<string, unknown>, signal: AbortSignal): Promise<string | undefined> {
    const call = ownToolCall(own, args, "", this.start.cwd);
    this.arrived = [...this.arrived.slice(-MAX_ARRIVED), { tool: call.raw.tool, args }];
    const { turn } = this;
    const over = () => !this.running || this.interrupting || this.closed || this.turn !== turn || signal.aborted || this.backend.blocked !== undefined;
    if (over()) return TURN_OVER;
    if ("core" in own && own.core === WAIT_TOOL) return undefined;
    call.callId = this.idOf(call);
    const d = await this.decide(call);
    if (d.action === "deny") return d.reason;
    // The arguments cannot be changed or answered on the way.
    if (d.action !== "allow") return "5ilence could not apply this call as asked";
    return over() ? TURN_OVER : undefined;
  }

  /** The id the AI told this call under, for the row in the chat. Not every AI tells before it calls. */
  private idOf(call: ToolCall): string {
    for (const [id, t] of this.calls) {
      if (this.judged.has(id) || this.ended.has(id) || this.isOld(id)) continue;
      const told = ownCall(t, this.of);
      if (told?.raw.tool !== call.raw.tool || !tells(told.args, call.args)) continue;
      this.judged.add(id);
      return id;
    }
    return `core-${++this.coreCalls}`;
  }

  /**
   * An ended call in the name of a tool of the core: `true` when one came, and the core judged that. When none came, something else ran
   * under this name. `undefined`: no such call.
   */
  private cameToCore(t: AcpToolCall): boolean | undefined {
    const told = ownCall(t, this.of);
    if (!told) return undefined;
    const id = str(t.toolCallId);
    if (this.matched.has(id)) return true;
    // An AI that tells no arguments leaves nothing to tell two calls apart by.
    const i = this.arrived.findIndex((a) => a.tool === told.raw.tool && (!Object.keys(told.args).length || tells(told.args, a.args)));
    if (i < 0) return false;
    this.arrived.splice(i, 1);
    this.matched.add(id);
    return true;
  }

  outdated(): boolean {
    return this.shared?.changed() === true;
  }

  // ---- its mode --------------------------------------------------------------------------------

  /** Model and thinking level, then the mode once more: an AI may drop it with the model. Without that it does not go on. */
  override async setModel(model?: string, effort?: Effort): Promise<void> {
    this.setting++;
    try {
      await super.setModel(model, effort);
      if (model) this.model = model;
    } finally {
      try {
        await this.holdMode();
      } finally {
        this.setting--;
      }
    }
  }

  /** The core holds Ask and Plan itself (`decide`); the AI stays in the mode it was checked in. */
  async setMode(_mode: Mode): Promise<void> {}

  private async holdMode(): Promise<void> {
    const { mode } = this.backend.ai;
    if (mode === undefined) return;
    this.setting++;
    try {
      this.currentMode = mode;
      if (this.modeOption) {
        const res = await this.rpc.request<Record<string, unknown>>("session/set_config_option", { sessionId: this.sessionId, configId: this.modeOption, value: mode });
        this.onConfig(res);
        // ACP has it answer with all options as they are now: no word of the mode is no mode.
        if (configOption(res, this.modeOption)?.currentValue !== mode) throw new Error("it does not say that it took it");
      }
      else await this.rpc.request("session/set_mode", { sessionId: this.sessionId, modeId: mode });
      if (this.currentMode !== mode) throw new Error(`it is in "${this.currentMode}"`);
    } catch (e) {
      const why = new Error(`${this.backend.ai.name} does not take the mode "${mode}" it was checked in (${errMsg(e)}).`);
      if (this.opened && !this.closed) this.broken(why.message);
      throw why;
    } finally {
      this.setting--;
    }
  }

  protected override onConfig(res: Record<string, unknown> | undefined): void {
    for (const id of this.config.keys()) {
      const v = configOption(res, id)?.currentValue;
      if (typeof v === "string") this.config.set(id, v);
    }
    const mode = this.modeOption ? configOption(res, this.modeOption)?.currentValue : undefined;
    if (typeof mode === "string") this.inMode(mode);
  }

  private inMode(mode: string): void {
    const checked = this.backend.ai.mode;
    this.currentMode = mode;
    if (mode === checked || this.setting || this.closed) return;
    this.broken(`${this.backend.ai.name} went from the mode it was checked in${checked === undefined ? "" : ` ("${checked}")`} to "${mode}", where it may act without asking. It was stopped; send a message to start it again.`);
  }

  protected override onUpdate(u: AcpUpdate): void {
    if (u.sessionUpdate === "config_option_update") this.onConfig(u);
    // The older way to say it. An AI that has both may use other names there.
    if (u.sessionUpdate === "current_mode_update" && (!this.modeOption || this.hasModes)) this.inMode(str(u.currentModeId));
    if (u.sessionUpdate !== "usage_update") return;
    const { used, size } = u as { used?: unknown; size?: unknown };
    if (typeof used === "number" && typeof size === "number" && used && size) this.emit({ type: "context", used, window: size, model: this.model });
  }

  // ---- what it asks for and runs ---------------------------------------------------------------

  /** Its id stands for another call from now on. */
  private forget(id: string): void {
    for (const s of [this.asked, this.started, this.ended, this.refused, this.ran, this.judged, this.matched]) s.delete(id);
    for (const m of [this.calls, this.allowed, this.endedIn, this.seenIn]) m.delete(id);
  }

  private isOld(id: string): boolean {
    return (this.seenIn.get(id) ?? this.turn) < this.turn;
  }

  private take(t: AcpToolCall): AcpToolCall {
    const all = merged(this.calls.get(str(t.toolCallId)), t);
    this.calls.set(str(t.toolCallId), all);
    this.seenIn.set(str(t.toolCallId), this.turn);
    this.backend.opts.onCall?.(all, toolCalls(all, this.of));
    return all;
  }

  protected async judge(request: AcpToolCall, options: AcpPermissionOption[]): Promise<AcpPermissionOutcome> {
    const id = str(request.toolCallId);
    // Nobody could tell two of them apart. After a breach in another chat nothing more is let through here either.
    if (!id || this.backend.blocked) return selectOption(options, "reject_once");
    if (this.ended.has(id) || this.isOld(id)) {
      this.forget(id);
      this.asked.add(id);
    }
    // Asked once more: only the new answer counts.
    this.refused.delete(id);
    this.allowed.delete(id);
    const t = this.take(request);
    const no = (why?: string) => {
      this.refused.add(id);
      if (why) this.denied.push({ text: why });
      return selectOption(options, "reject_once");
    };
    if (t.kind === "switch_mode") return no("changing the mode: 5ilence sets it, and the user switches between Ask, Plan and Agent there");
    if (hasReservedName(t)) return no(`${row(t, this.of).name}: its MCP server has a name that is kept for 5ilence; rename the server`);
    // It runs nothing yet: the call comes to the core next, and the card with it.
    if (ownCall(t, this.of, true)) {
      this.allowed.set(id, t);
      return selectOption(options, "allow_once");
    }
    // Whatever else it says about itself, it is no tool of the core.
    const calls = toolCalls(t, { ai: this.of.ai, cwd: this.of.cwd });
    let outcome: AcpPermissionOutcome = CANCELLED;
    for (const call of calls) {
      this.judging.add(id);
      try {
        ({ outcome } = await this.ask(call, options));
      } finally {
        this.judging.delete(id);
      }
      // A stopped turn: whatever was decided, ACP wants this answer.
      if (this.interrupting || this.closed) outcome = CANCELLED;
      if (!allows(outcome, options)) {
        no();
        return outcome;
      }
    }
    // What the cards showed; the AI may have sent more about the call meanwhile.
    this.allowed.set(id, t);
    return outcome;
  }

  protected override onToolCall(u: AcpToolCall & { sessionUpdate?: unknown }): void {
    const id = str(u.toolCallId);
    if (!id) return;
    if (u.sessionUpdate === "tool_call") {
      // An ended call that is told again: the same one, or another call under an old id.
      const again = this.ended.has(id) && this.endedIn.get(id) === this.turn && isOver(u) && sinceAllowed(this.calls.get(id) ?? u, merged(this.calls.get(id), u)) !== "changed";
      if (!again && (this.ended.has(id) || this.isOld(id))) this.forget(id); // an old one that never ended was allowed for something else
    }
    const old = this.calls.get(id);
    const t = this.take(u);
    if (this.ended.has(id)) {
      // Only what is new about it: its input is told late or is another one, or it ran after all.
      const since = sinceAllowed(old ?? t, t);
      if (since !== "same" || !this.ran.has(id)) this.judgeRun(id, t, since === "changed");
      return;
    }
    // Its arguments may still come.
    const known = isReadable(toolCalls(t, this.of)) && Object.keys(t.rawInput ?? {}).length > 0;
    if (!this.started.has(id) && !this.asked.has(id) && !["in_progress", "completed", "failed"].includes(str(t.status)) && !known) return;
    super.onToolCall({ ...t, kind: t.kind || "other" });
    if (!this.ended.has(id)) return;
    this.endedIn.set(id, this.turn);
    if (this.asked.has(id)) this.judgeRun(id, t); // else `unasked` had it
  }

  /** An ended call, held to what was said when it was asked about. `changed`: it says something else than when it ended. */
  private judgeRun(id: string, t: AcpToolCall, changed = false): void {
    if (this.cameToCore(t) !== undefined) return this.unasked(t);
    if (!hasRun(t)) return;
    this.ran.add(id);
    const allowed = this.allowed.get(id);
    if (this.refused.has(id)) return this.unasked(t, "refused");
    if (!allowed || this.judging.has(id)) return this.unasked(t); // never asked, or done before it was answered
    const since = changed ? "changed" : sinceAllowed(allowed, t);
    if (since !== "same") this.unasked(t, since);
  }

  protected row(t: AcpToolCall) {
    return row(t, this.of);
  }

  protected result(t: AcpToolCall) {
    return result(t, this.of);
  }

  /**
   * It ended without a question, or is not what was allowed. The verdict is there before the next line of the AI is read: the end of its
   * turn may be in the same piece.
   */
  protected unasked(t: AcpToolCall, how: UnaskedHow = "unasked"): void {
    const came = this.cameToCore(t);
    if (came) return;
    if (came === false) how = "changed";
    if (!hasRun(t)) return;
    this.ran.add(str(t.toolCallId));
    const calls = toolCalls(t, this.of);
    const { name } = this.backend.ai;
    // Its word was that it cannot open pages.
    const v = this.verdictOn(calls, how, how === "unasked" && this.backend.opts.webUnchecked === true && takesAddress(t, calls));
    if (v.action === "go_on") return;
    // Files stay on this machine, and a command is judged by its own codes. Of a call nobody can read, not even the kind is sure.
    const sendsKey = (c: ToolCall) => (c.name === UNREADABLE || !["shell", "write", "edit", "read", "search"].includes(c.kind)) && secretArgs([c.raw.input, c.args]).length > 0;
    const key = calls.some(sendsKey) ? " It may have sent out a key, token or password: if so, change that key." : "";
    const did = calls.map((c) => (sendsKey(c) ? (c.name === UNREADABLE ? "a call 5ilence cannot read" : c.name) : str(c.args.command)) || (c.name === UNREADABLE && str(t.title)) || [c.name, str(c.args.path) || str(c.args.url)].filter(Boolean).join(" ")).join(", ").slice(0, 200);
    if (v.action === "stop") {
      if (!this.closed) this.broken(`${name} did this, and ${v.why}: ${did}. The turn was stopped; send a message to go on.${key}`);
      return;
    }
    const why = `${name} did this without asking${how === "refused" ? ", after it was refused" : ""}: ${did}. 5ilence cannot hold it to your permissions and will not use it until it is checked again.${key}`;
    this.backend.block(why);
    if (!this.closed) this.broken(why);
  }

  /** The core has the rules. Without an answer, what can change something counts as a breach. */
  private verdictOn(calls: ToolCall[], how: UnaskedHow, off: boolean): Unasked {
    try {
      if (this.core.unasked) return this.core.unasked(calls, how, off);
    } catch {
      /* as if there were no core to ask */
    }
    if (off) return { action: "off" };
    if (how === "changed") return { action: "stop", why: "it is not what was allowed" };
    if (how !== "late" && calls.some(canChange)) return { action: "off" };
    return how === "refused" ? { action: "stop", why: "after it was refused" } : { action: "go_on" };
  }

  // ---- a turn ----------------------------------------------------------------------------------

  protected override turnStarting(): void {
    this.turn++;
  }

  protected override turnEnding(): void {
    clearTimeout(this.stopTimer);
  }

  /** Codex ends its turn when it is refused something and tells its model nothing; Claude goes on by itself (T-367.1). */
  protected resendLimit(reason: string): number {
    return reason === "cancelled" ? MAX_DENIED_CONTINUES : 0;
  }

  /** `cancelled` without a stop of the user is the AI's answer to a refusal, and the turn is over like any other: the chat may go on in a worktree. */
  protected override finish(reason: string): void {
    if (reason === "cancelled" && !this.interrupting) this.endTurn("completed", reason);
    else super.finish(reason);
  }

  protected promptFailed(message: string): void {
    const code = this.closed ? "backend_crashed" : errorCode(message);
    this.emit({ type: "error", code, message, retryable: code === "rate_limited" || code === "overloaded" || code === "backend_crashed" });
    this.endTurn(code === "quota_exhausted" ? "quota" : "error");
  }

  /** The adapter ends it: the next message gets a new process. */
  protected override broken(reason: string): void {
    this.processExited = true;
    super.broken(reason);
  }

  // ---- SessionHandle ---------------------------------------------------------------------------

  async send(msg: UserMessage): Promise<void> {
    this.beginTurn();
    // Another chat may have shown what this AI does.
    if (this.backend.blocked) return this.broken(this.backend.blocked);
    // What the core says to a chat is about its own tools.
    const aboutTools = !this.start.coreTools?.length || this.pipe ? this.start.systemAppend : "";
    const intro = this.firstPrompt ? [aboutTools, this.start.personal].filter(Boolean).join("\n\n") : "";
    this.firstPrompt = false;
    this.prompt(intro ? `${intro}\n\n---\n\n${msg.text}` : msg.text, msg.images);
  }

  override async interrupt(): Promise<void> {
    await super.interrupt();
    if (!this.running) return;
    clearTimeout(this.stopTimer);
    this.stopTimer = setTimeout(() => {
      if (!this.running) return;
      this.flushMessage();
      this.processExited = true;
      this.endTurn("interrupted");
      void this.close();
    }, this.backend.opts.stopMs ?? 10_000);
  }

  override exited() {
    // Nothing to go on from: the new session gets the whole chat.
    return this.processExited ? {} : undefined;
  }

  async refusesImages(): Promise<string | undefined> {
    return this.images ? undefined : `${this.backend.ai.name} cannot read images. Pick another AI, or send the message without them.`;
  }

  private closing: Promise<void> | undefined;

  override close(): Promise<void> {
    clearTimeout(this.stopTimer);
    this.closed = true;
    this.pipe?.close();
    // The tree first: once stdin is closed the root may end, and what it started runs on where nobody finds it.
    return (this.closing ??= this.program.stop().catch(() => {}).then(() => this.rpc.close()));
  }
}

/** Do the arguments an AI told say the same as those that came? It may add some the tool does not know. */
const tells = (told: Record<string, unknown>, came: Record<string, unknown>) => Object.keys(came).every((k) => sameKey(told[k]) === sameKey(came[k]));

/** Is `outcome` a yes? */
const allows = (outcome: AcpPermissionOutcome, options: AcpPermissionOption[]) => outcome.outcome.outcome === "selected" && outcome.outcome.optionId === options.find((o) => o.kind === "allow_once")?.optionId;

const isOver = (t: AcpToolCall) => t.status === "completed" || t.status === "failed";

/** A failed call ran only if it has an exit code: its own rules may have refused it. */
const hasRun = (t: AcpToolCall) => t.status === "completed" || hasExitCode(t);

/** A command that ended says how. */
function hasExitCode(t: AcpToolCall): boolean {
  const out = t.rawOutput;
  return typeof out === "object" && out !== null && Object.entries(out).some(([k, v]) => /^exit_?code$/i.test(k) && typeof v === "number");
}
