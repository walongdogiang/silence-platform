// One chat with an agent over ACP: what is the same for every such agent (T-367.4). It holds the state of a turn (which prompt
// runs, which calls were refused, which core tool calls were approved) in one place, because a decision that comes too late must
// never count for the next prompt (T-263, T-271, T-283).
//
// What an agent's calls mean, and what it may do without asking, is its adapter's to say: `judge`, `row`, `result` and `unasked`
// have no default. A failure is a reject, an unknown request a JSON-RPC error, and `allow_always` is never chosen.
import type { BackendEvent, BackendHooks, BackendModel, Decision, Effort, SessionHandle, StartOptions, StopReason, ToolCall, UserMessage } from "../../types.js";
import { METHOD_NOT_FOUND, RpcError, RpcPeer, type RpcProcess } from "../jsonRpc.js";
import { type CoreToolPipe, WAIT_TOOL } from "./coreToolPipe.js";
import { addUsage, CANCELLED, commandNames, configOption, modelsOf, selectOption, stopOf, type AcpPermissionOption, type AcpPermissionOutcome, type AcpToolCall, type Usage } from "./protocol.js";

/** Start of the prompt the adapter sends itself after refused calls: part of the same turn, not a typed prompt. */
export const DENIED_PROMPT_HEAD = "5ilence refused these calls:";

/** What the agent should do about its refused calls: a file that changed is read and asked about again (T-274), the rest is left alone. */
const deniedAdvice = (denied: ReadonlyArray<{ retry?: true }>) =>
  denied.every((d) => d.retry)
    ? "Do what each line says, then go on with the task and give your answer."
    : `Do not retry them${denied.some((d) => d.retry) ? ", except a file that changed: do what its line says" : ""}. Continue the task without them and give your answer.`;

const str = (v: unknown) => (typeof v === "string" ? v : "");
export const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));

export type AcpUpdate = Record<string, unknown> & AcpToolCall;

export abstract class AcpSession implements SessionHandle {
  protected readonly rpc: RpcPeer;
  protected sessionId = "";
  protected model = "";
  /** Models and the agent's defaults from `session/new` / `session/load` (T-132). */
  protected modelList: BackendModel[] = [];
  /** Which config options are the model and the thinking level; agents name them differently (T-367.1). */
  private configIds = { model: "", effort: "" };
  /** Config values sent so far: a value already set is not sent again. */
  protected readonly config = new Map<string, string>();
  protected running = false;
  /** Goes up when the agent gets a prompt and when a turn ends: a decision asked for before that is dropped (T-263). */
  private promptGen = 0;
  protected closed = false;
  /** The process ended by itself, not by `close` (T-268). */
  protected processExited = false;
  protected interrupting = false;
  /** Replayed history of `session/load` is not this turn's output. */
  private loading = false;
  private turnStartedAt = 0;
  protected text = "";
  /** How much of `text` was shown. */
  private shownText = 0;
  private msgCount = 0;
  /** Calls the core refused in the current prompt (sent back to the agent, see `resendLimit`). */
  protected denied: Array<{ text: string; retry?: true }> = [];
  private continues = 0;
  private usage: Usage | undefined;
  /** Core tools (T-152.5): the pipe the MCP bridge talks to. Its tickets live as long as a prompt. */
  protected pipe: CoreToolPipe | undefined;
  /** Tool calls the agent asked permission for. */
  protected readonly asked = new Set<string>();
  protected readonly started = new Set<string>();
  protected readonly ended = new Set<string>();

  /** `agent.process` and `agent.name`: how errors name its process, and the agent itself. No method of the adapter is called in here: its fields are not set yet. */
  constructor(
    proc: RpcProcess,
    private readonly agent: { process: string; name: string },
    protected readonly start: StartOptions,
    private readonly hooks: BackendHooks,
  ) {
    this.rpc = new RpcPeer(
      proc,
      {
        onRequest: (m, p) => this.onRequest(m, (p ?? {}) as Record<string, unknown>),
        onNotify: (m, p) => this.onNotify(m, (p ?? {}) as Record<string, unknown>),
        onExit: (reason) => this.onExit(reason),
      },
      agent.process,
    );
  }

  // ---- what each agent has to say --------------------------------------------------------------
  // `t` is one message of the agent, never put together with earlier ones of the same call: an update may carry only what
  // changed, and a first `tool_call` may come without its arguments (T-367.1). An adapter whose agent does that has to keep them.

  /** Answers a permission request: what the call is, then `ask` (or `askCore` for a core tool). */
  protected abstract judge(t: AcpToolCall, options: AcpPermissionOption[]): Promise<AcpPermissionOutcome>;
  /** Name and arguments of a call's row in the chat. */
  protected abstract row(t: AcpToolCall): { name: string; args: Record<string, unknown> };
  /** What a finished call gave, from its last update. */
  protected abstract result(t: AcpToolCall): { output: string; files?: string[]; untrusted: boolean };
  /** A call ended, well or not, that never asked for permission: `broken` when it had to ask. */
  protected abstract unasked(t: AcpToolCall): void;
  /**
   * How many times in a turn the reasons of refused calls go out as a new prompt, once the agent stopped with `reason`. 0 for an
   * agent that tells its model about a refusal and goes on by itself.
   */
  protected abstract resendLimit(reason: string): number;
  /** `session/prompt` failed while the turn ran: report it and end the turn. */
  protected abstract promptFailed(message: string): void;
  abstract send(msg: UserMessage): Promise<void>;

  // ---- where an agent may step in --------------------------------------------------------------

  protected turnStarting(): void {}
  /** The turn is over, `turn.end` not sent yet: whatever could still stop a turn has to go here. */
  protected turnEnding(): void {}
  /** The slash commands the agent offers. Whatever the session: they can come before the answer that names it, and while one is loaded. */
  protected onCommands(_names: string[]): void {}
  /** Every update of this session, before it is shown. */
  protected onUpdate(_u: AcpUpdate): void {}
  /** The answer to a config option that was set: it lists all options with their values now. */
  protected onConfig(_res: Record<string, unknown> | undefined): void {}
  /** How much of the text so far may be shown. */
  protected showable(text: string): number {
    return text.length;
  }

  /** A prompt was answered: its text and usage are taken in. True: the turn was ended here, nothing else follows. */
  protected settle(res: Record<string, unknown> | undefined): boolean {
    this.flushMessage();
    this.usage = addUsage(this.usage, res?.usage);
    return false;
  }

  /** The end of a turn that `settle` did not end, after its usage was reported. */
  protected finish(reason: string): void {
    this.endTurn(stopOf(reason, this.interrupting), reason);
  }

  // ---- opening ---------------------------------------------------------------------------------

  protected async newSession(params: Record<string, unknown>): Promise<Record<string, unknown> | undefined> {
    const res = await this.rpc.request<Record<string, unknown>>("session/new", params);
    this.sessionId = str(res?.sessionId);
    return res;
  }

  protected async loadSession(id: string, params: Record<string, unknown>): Promise<Record<string, unknown> | undefined> {
    this.loading = true;
    let res: Record<string, unknown> | undefined;
    try {
      res = await this.rpc.request<Record<string, unknown>>("session/load", { sessionId: id, ...params });
    } finally {
      this.loading = false;
    }
    this.sessionId = id;
    return res;
  }

  /** Models and current values from the answer that opened the session; `ids`: this agent's options for the model and the thinking level. */
  protected readConfig(res: Record<string, unknown> | undefined, ids: { model: string; effort: string }, images: boolean): void {
    this.configIds = ids;
    this.modelList = modelsOf(configOption(res, ids.model), configOption(res, ids.effort), images);
    for (const id of [ids.model, ids.effort]) {
      const v = configOption(res, id)?.currentValue;
      if (typeof v === "string") this.config.set(id, v);
    }
  }

  protected emit(e: BackendEvent): void {
    try {
      this.hooks.emit(e);
    } catch {
      /* a listener error must not break the stream */
    }
  }

  // ---- agent → client requests -----------------------------------------------------------------

  private async onRequest(method: string, p: Record<string, unknown>): Promise<unknown> {
    if (method !== "session/request_permission") throw new RpcError(METHOD_NOT_FOUND, `5ilence does not handle ${method}`);
    const options = (p.options as AcpPermissionOption[] | undefined) ?? [];
    if (str(p.sessionId) !== this.sessionId || this.interrupting || this.closed) return CANCELLED;
    const t = (p.toolCall ?? {}) as AcpToolCall;
    const id = str(t.toolCallId);
    if (id) this.asked.add(id);
    return this.judge(t, options);
  }

  /** Ask the core; a failure is a deny, never an allow. */
  protected async decide(call: ToolCall): Promise<Decision> {
    try {
      return await this.hooks.decide(call);
    } catch (e) {
      return { action: "deny", reason: `harness unavailable: ${errMsg(e)}` };
    }
  }

  /**
   * The core's decision on `call`, as the answer to the agent. `refused`: it was refused while its prompt still runs; false for a
   * refusal that came later, which is nobody's in the turn that runs now.
   */
  protected async ask(call: ToolCall, options: AcpPermissionOption[]): Promise<{ outcome: AcpPermissionOutcome; refused: boolean }> {
    const gen = this.promptGen;
    const d = await this.decide(call);
    const current = this.promptGen === gen;
    // An approval that comes after its prompt ended or was stopped runs nothing (T-283): agy 1.6.0 drops the call by
    // itself, another agent or version might not.
    if (d.action === "allow" && (this.interrupting || this.closed || !current)) return { outcome: CANCELLED, refused: false };
    // ACP cannot run a changed input: `modify` and `answer` are not an approval of this call.
    // `allow_always` is never chosen: every call comes back to the core.
    if (d.action === "allow" && options.some((o) => o.kind === "allow_once")) return { outcome: selectOption(options, "allow_once"), refused: false };
    const why = d.action === "deny" ? d.reason : "5ilence could not apply this call as asked";
    // A quiet deny (T-228: the chat moves to a worktree first) must not be followed by "continue without it".
    // A refusal that comes after its prompt ended is not the next prompt's to report (T-271).
    if (current && !(d.action === "deny" && d.quiet)) this.denied.push({ text: `${call.name}${call.args.path ? ` ${String(call.args.path)}` : call.args.command ? ` \`${String(call.args.command).slice(0, 200)}\`` : ""}: ${why}`, ...(d.action === "deny" && d.retry ? { retry: true as const } : {}) });
    return { outcome: selectOption(options, "reject_once"), refused: current };
  }

  /**
   * A call to the chat's own core tool `name`: the core decides here and leaves a ticket for the bridge; the agent is
   * always let through, so a refusal reaches the model as the tool's answer (as on Claude and Codex)
   * instead of ending its turn. A decision that comes too late leaves no ticket, a refusal neither.
   * `core_wait` runs nothing new (it reads a call already approved). Only for a tool the pipe serves: the ticket is what stops a call.
   */
  protected async askCore(name: string, call: ToolCall, options: AcpPermissionOption[]): Promise<AcpPermissionOutcome> {
    const { pipe } = this;
    if (!pipe?.has(name) || !options.some((o) => o.kind === "allow_once")) return selectOption(options, "reject_once");
    if (name !== WAIT_TOOL) {
      const gen = this.promptGen;
      const d = await this.decide(call);
      if (this.interrupting || this.closed || this.promptGen !== gen) return CANCELLED;
      // ACP cannot run a changed input: `modify` and `answer` are not an approval of this call.
      pipe.ticket(name, call.args, d.action === "allow" ? { allow: true } : { allow: false, reason: d.action === "deny" ? d.reason : "5ilence could not apply this call as asked" });
    }
    return selectOption(options, "allow_once");
  }

  // ---- notifications ---------------------------------------------------------------------------

  private onNotify(method: string, p: Record<string, unknown>): void {
    if (method !== "session/update") return;
    const u = (p.update ?? {}) as AcpUpdate;
    if (u.sessionUpdate === "available_commands_update") return this.onCommands(commandNames(u));
    if (str(p.sessionId) !== this.sessionId || this.loading || this.closed) return;
    this.onUpdate(u);
    if (this.closed) return; // the adapter stopped it for what this update says
    switch (u.sessionUpdate) {
      case "agent_message_chunk": {
        const c = u.content as { type?: string; text?: string } | undefined;
        if (c?.type === "text" && c.text) {
          this.text += c.text;
          this.show(this.showable(this.text));
        }
        return;
      }
      case "agent_thought_chunk": {
        const c = u.content as { type?: string; text?: string } | undefined;
        if (c?.type === "text" && c.text) this.emit({ type: "thinking.delta", text: c.text });
        return;
      }
      case "tool_call":
      case "tool_call_update":
        this.onToolCall(u);
        return;
      default:
        return; // plans, mode/config updates, session info: not used yet
    }
  }

  protected onToolCall(t: AcpToolCall): void {
    const id = str(t.toolCallId);
    if (!id) return;
    if (!this.started.has(id) && t.kind) {
      this.flushMessage();
      this.started.add(id);
      const { name, args } = this.row(t);
      this.emit({ type: "tool.start", callId: id, name, args });
    }
    if ((t.status === "completed" || t.status === "failed") && !this.ended.has(id)) {
      this.ended.add(id);
      try {
        const { output, files, untrusted } = this.result(t);
        this.emit({ type: "tool.end", callId: id, ok: t.status === "completed", output, ...(files ? { files } : {}), untrusted });
      } finally {
        if (!this.asked.has(id)) this.unasked(t); // whatever is wrong with its result
      }
    }
  }

  /** The agent did what it must not: stop it, say why, and close. */
  protected broken(reason: string): void {
    this.emit({ type: "error", code: "unsupported", message: reason, retryable: false });
    this.cancel();
    this.endTurn("error");
    void this.close();
  }

  /** Send the text up to `end` that was not sent yet. */
  private show(end: number): void {
    if (end <= this.shownText) return;
    this.emit({ type: "text.delta", text: this.text.slice(this.shownText, end) });
    this.shownText = end;
  }

  /** Text so far becomes one assistant message (before a tool call and at the end of a prompt). */
  protected flushMessage(): void {
    this.show(this.text.length);
    this.shownText = 0;
    if (!this.text.trim()) {
      this.text = "";
      return;
    }
    this.emit({ type: "message", role: "assistant", content: [{ type: "text", text: this.text }], messageId: `${this.sessionId}:${++this.msgCount}` });
    this.text = "";
  }

  // ---- a turn ----------------------------------------------------------------------------------

  protected beginTurn(): void {
    this.turnStartedAt = Date.now();
    this.running = true;
    this.text = "";
    this.shownText = 0; // a turn that failed half-way left it where it was
    this.continues = 0;
    this.usage = undefined;
    this.turnStarting();
  }

  /** `images`: only of the user's own message; what the adapter sends after it is about calls. */
  protected prompt(text: string, images: NonNullable<UserMessage["images"]> = []): void {
    this.denied = [];
    this.promptGen++;
    this.pipe?.dropTickets();
    const { repoConfigOk } = this.start;
    if (!repoConfigOk) return this.sendPrompt(text, images);
    const gen = this.promptGen;
    void repoConfigOk().catch(() => false).then((ok) => {
      if (!this.running || this.closed || this.promptGen !== gen) return;
      if (this.interrupting) return this.endTurn("interrupted");
      if (ok) return this.sendPrompt(text, images);
      this.emit({ type: "error", code: "unsupported", message: `What this repository makes ${this.agent.name} run (hooks, plugins, MCP servers) changed and is not approved yet. Send a message to look at it.`, retryable: false });
      this.endTurn("error");
    });
  }

  private sendPrompt(text: string, images: NonNullable<UserMessage["images"]>): void {
    // `session/prompt` answers when the agent's turn ends; events stream meanwhile.
    this.rpc.request<Record<string, unknown>>("session/prompt", { sessionId: this.sessionId, prompt: [{ type: "text", text }, ...images.map((i) => ({ type: "image", mimeType: i.mediaType, data: i.data }))] }).then(
      (res) => this.onPromptDone(res),
      (e: unknown) => {
        if (this.running) this.promptFailed(errMsg(e));
      },
    );
  }

  private onPromptDone(res: Record<string, unknown> | undefined): void {
    if (!this.running || this.settle(res)) return;
    const reason = str(res?.stopReason);
    if (this.denied.length && !this.interrupting && this.continues < this.resendLimit(reason)) {
      this.continues++;
      return this.prompt(`${DENIED_PROMPT_HEAD}\n${this.denied.map((d) => `- ${d.text}`).join("\n")}\n\n${deniedAdvice(this.denied)}`);
    }
    this.emitUsage();
    this.finish(reason);
  }

  protected emitUsage(): void {
    if (this.usage) this.emit({ type: "usage", ...this.usage, usd: 0, usdKind: "none", model: this.model });
  }

  protected endTurn(stop: StopReason, backendStop?: string, outage?: Extract<BackendEvent, { type: "turn.end" }>["outage"]): void {
    if (!this.running) return;
    this.running = false;
    this.promptGen++;
    this.interrupting = false;
    this.turnEnding();
    this.pipe?.clear();
    this.emit({ type: "turn.end", stop, ...(backendStop ? { backendStop } : {}), durationMs: this.turnStartedAt ? Date.now() - this.turnStartedAt : 0, ...(outage ? { outage } : {}) });
  }

  private onExit(reason: string): void {
    this.pipe?.close();
    if (this.closed) return;
    this.closed = true;
    this.processExited = true;
    if (this.running) {
      this.emit({ type: "error", code: "backend_crashed", message: `${this.agent.process} ${reason}`, retryable: true });
      this.endTurn("error");
    }
  }

  protected cancel(): void {
    this.rpc.notify("session/cancel", { sessionId: this.sessionId });
  }

  // ---- SessionHandle ---------------------------------------------------------------------------

  exited(): { resume?: StartOptions["resume"] } | undefined {
    return this.processExited ? { resume: { backendSessionId: this.sessionId, fork: false } } : undefined;
  }

  async interrupt(): Promise<void> {
    if (!this.running) return;
    this.interrupting = true;
    this.cancel();
  }

  /**
   * Model and thinking level from the next prompt (T-132), as ACP `session/set_config_option`. A missing
   * one is the agent's default (the value a new session starts with).
   */
  async setModel(model?: string, effort?: Effort): Promise<void> {
    const m = model ?? this.modelList.find((x) => x.isDefault)?.id;
    const e = effort ?? this.modelList.find((x) => x.id === m)?.defaultEffort;
    for (const [id, value] of [[this.configIds.model, m], [this.configIds.effort, e]] as const) {
      if (!id || !value || this.config.get(id) === value) continue;
      const res = await this.rpc.request<Record<string, unknown>>("session/set_config_option", { sessionId: this.sessionId, configId: id, value });
      this.config.set(id, value);
      this.onConfig(res);
    }
  }

  async models(): Promise<BackendModel[]> {
    return this.modelList;
  }

  async close(): Promise<void> {
    this.pipe?.close();
    if (this.closed) return;
    this.closed = true;
    this.rpc.close();
  }
}
