// AIs that run beside a chat: the children of `delegate`, reviewers, the summarizer. What they need of the session manager,
// which owns the chats, comes in as `SideHost`. The children of a chat are shown under it, with what they do, and can be
// stopped one by one (T-372.7): `children`, `child_event`, `session.child`, `session.stop_child`.
import { randomUUID } from "node:crypto";
import type { AiList } from "../ais/list.js";
import { OutOfQuota, type Backend, type BackendEvent, type Decision, type Effort, type SessionHandle, type ToolCall } from "../backends/types.js";
import { CHILD_SYSTEM, childPrompt, MAX_DELEGATES_PER_TURN, MAX_RESEARCH_AT_ONCE, parseDelegateArgs, RESEARCH_SYSTEM, seesDiff, STOPPED_BY_USER, workspaceDiff, wrapResult } from "../delegate/delegate.js";
import { ON_YOUR_OWN, type RoleId, type Roles, selfRefusal, Targets, withTarget } from "../delegate/roles.js";
import { onlyReads } from "../permissions/modes.js";
import type { Unasked, UnaskedHow } from "../permissions/unasked.js";
import type { RuleSet } from "../permissions/rules.js";
import type { RepoFiles } from "../repoConfig/review.js";
import type { AuditLog } from "../store/audit.js";
import type { ChatBody } from "../store/chatLog.js";
import { classify } from "../risk/classify.js";
import { ChildLog, type ChildEvent } from "./childLog.js";
import { CLOSE_MS, obj, STOPPED_REASON, str, within } from "./common.js";
import type { ClientEvent, Session } from "./manager.js";
import { assistantText } from "./oneCall.js";

/** `runSide` failures the automatic review tells apart (T-103.8). */
export const SIDE_TIMEOUT = "the other AI took too long";
export const SIDE_QUOTA = "the other AI is out of quota";
/** Why a CLI cannot run a side task (T-173): remembered for UNREADY_HOLD_MS so the next one is skipped. */
export type Unready = "not_installed" | "login";
const UNREADY_HOLD_MS = 5 * 60_000;
/** How long the AI of a chat waits for what it started on its own, a card of the child included (T-414): nobody may be there to stop it. */
const SELF_MS = 10 * 60_000;
/** Turns a child session may take (it answers once; this only stops a runaway). */
export const CHILD_MAX_TURNS = 40;
/** How long a child the user stopped may take to end its turn before its CLI is closed. */
const STOP_CHILD_MS = 3_000;
/** How long a CLI that is still starting counts as busy once nobody waits for it. It is closed whenever it comes up. */
const START_MS = 30_000;

/** A `runSide` failure whose cause is known (T-173); `message` is the CLI's own hint (install / log in). */
export class SideFailure extends Error {
  constructor(
    readonly reason: Unready,
    message: string,
  ) {
    super(message);
  }
}

const KEEP_PICK = "The user chose this AI in Settings → AI roles: tell the user, and do not hand the task to another AI unless the user says so.";
/** What the delegating AI, or the user (`forUser`), reads when an AI cannot take the task now (T-173). `picked`: the user's own choice for the role (T-413). */
export function notReadyText(name: string, why: Unready | "quota", quotaUntil?: number, forUser = false, picked = false, self = false): string {
  const what =
    why === "quota"
      ? `${name} is out of quota${quotaUntil ? ` until ${new Date(quotaUntil).toISOString()}` : ""}`
      : why === "login"
        ? `${name} is not logged in${forUser ? "" : " (the user must log in to it)"}`
        : `${name} is not installed${forUser ? "" : " (the user must install it)"}`;
  if (forUser) return `${what}. Pick another AI.`;
  if (self) return `${what}; it was not started. ${ON_YOUR_OWN}`;
  if (picked) return `${what}; it was not started. ${KEEP_PICK}`;
  return `${what}; it was not started. Use another AI or do the task yourself, and tell the user.`;
}

export function quotaEvent(cli: string, ev: Extract<BackendEvent, { type: "quota" }>): ClientEvent {
  return {
    type: "quota",
    cli,
    status: ev.status,
    ...(typeof ev.resetsAt === "number" ? { resets_at: ev.resetsAt } : {}),
    ...(typeof ev.utilization === "number" ? { utilization: ev.utilization } : {}),
    ...(typeof ev.window === "string" ? { window: ev.window } : {}),
  };
}

/** Same shape as in packages/protocol: a child of `delegate` that runs. `since` in ms; `waiting`: a permission card of it waits for the user. */
export interface ChildAi {
  id: string;
  cli: string;
  goal: string;
  since: number;
  waiting?: true;
}
/** How a child ended. `why`: of one that failed. */
export interface ChildEnd {
  id: string;
  how: "finished" | "stopped" | "failed";
  why?: string;
}

/** A child of `delegate`, from the call to its answer. */
interface Child {
  readonly at: Omit<ChildAi, "waiting">;
  readonly role: RoleId;
  /**
   * It is to end: the user stopped it, alone or with its chat; the turn of its chat broke off; or it took too long. Its own: the chat's `aborted` is
   * over with the next message, which must not wake an old child.
   */
  stopped?: "user" | "turn" | "late";
  /** The chat's AI goes on at once with this error, wherever the child is: its diff may still be read. */
  leave: (err: Error) => void;
  readonly log: ChildLog;
}

/** One AI beside a chat, from before its CLI starts until that is closed. */
export interface SideRun {
  /** Stop of the chat: its turn is ended; while it starts it gets no message. */
  abort(): void;
  /** Stop of it alone: whoever waits for it goes on at once with `err`, its CLI ends behind that. */
  stop(err: Error): void;
  /** Its chat is closed: nobody waits for the answer any more. */
  drop(): void;
  /** Quitting. */
  close(opts: { quit: true }): Promise<unknown>;
  child?: Child;
}

export interface SideOptions {
  cli: string;
  id: string;
  prompt: string;
  systemAppend: string;
  maxTurns: number;
  decide: (call: ToolCall) => Promise<Decision>;
  taint: () => void;
  timeoutMs?: number;
  abortable?: boolean;
  model?: string;
  effort?: Effort;
  /** The user picked this AI (T-413): without a `model` it runs its own default, not the model of the chat. */
  picked?: true;
  child?: Child;
}

/** What `SideRuns` needs of the session manager; each member is the manager's own of that name. */
export interface SideHost {
  ais: AiList;
  roles: Roles;
  audit: AuditLog;
  /** The open chat of this id. */
  open(id: string): Session | undefined;
  quitting(): boolean;
  /** Number of the last event sent. */
  seq(): number;
  emit(s: Session, ev: ClientEvent): void;
  chatNow(s: Session, body: ChatBody): Promise<void>;
  track(p: Promise<unknown>): void;
  decide(s: Session, call: ToolCall, cli: string): Promise<Decision>;
  /** Ends the cards of one child, as Stop does those of the chat. */
  denyChild(s: Session, child: string): void;
  unasked(s: Session, calls: ToolCall[], cli: string, how?: UnaskedHow, off?: boolean): Unasked;
  outOfQuota(cli: string): boolean;
  quotaUntil(cli: string): number | undefined;
  noteQuota(cli: string, ev: Extract<BackendEvent, { type: "quota" }>): void;
  spent(s: Session, cli: string, e: OutOfQuota): void;
  startError(s: Session, cli: string, e: unknown): { code: string; detail: string } | undefined;
  repoFiles(cli: string): RepoFiles | undefined;
  loadsConfig(s: Session, cli: string): boolean;
  configApproved(s: Session, cli: string): Promise<boolean>;
  watchedOnly(s: Session, cli: string): void;
  notAllowedHere(cli: string, s: Session): Error;
  /** Instead of `SELF_MS` (tests). */
  selfMs?: number | undefined;
}

export class SideRuns {
  /** Side runs whose CLI is not gone yet, per CLI (T-227: an account switch waits for none). */
  private readonly busy = new Map<string, number>();
  /** CLIs found not installed / not logged in by a side run → why and until when (T-173). */
  private readonly unready = new Map<string, { reason: Unready; until: number }>();
  /** Children that run, by chat id, oldest first. */
  private readonly children = new Map<string, Child[]>();
  /** Per chat, the children told to wait for the user. */
  private readonly toldWaiting = new Map<string, string>();

  /** Who gets each `delegate` call, from the gate to the run (T-413). */
  readonly targets: Targets;

  constructor(private readonly m: SideHost) {
    this.targets = new Targets(m.roles);
  }

  /** `shown`, what the user sees of a call: for `delegate` with the AI that gets it. */
  withTarget(s: Session, callId: string, name: string, args: Record<string, unknown>, shown = args): Record<string, unknown> {
    return name === "delegate" ? withTarget(args, this.targets.shown(s.id, callId, args, s.backend), shown) : shown;
  }

  // ---- what an AI can take now -----------------------------------------------------------------

  busyWith(cli: string): number {
    return this.busy.get(cli) ?? 0;
  }

  /** `cli` runs something beside the chats until the returned function is called. */
  hold(cli: string): () => void {
    this.busy.set(cli, this.busyWith(cli) + 1);
    let held = true;
    return () => {
      if (held) this.busy.set(cli, Math.max(0, this.busyWith(cli) - 1));
      held = false;
    };
  }

  /** `cli` runs again; or it does not, and the next side task skips it for a while (T-173). */
  ready(cli: string): void {
    this.unready.delete(cli);
  }
  notNow(cli: string, reason: Unready): void {
    this.unready.set(cli, { reason, until: Date.now() + UNREADY_HOLD_MS });
  }

  /** Why `cli` cannot take a side task now (T-173): out of quota, or recently not installed / not logged in. */
  notReady(cli: string): Unready | "quota" | undefined {
    if (this.m.outOfQuota(cli)) return "quota";
    const u = this.unready.get(cli);
    if (!u) return undefined;
    if (u.until > Date.now()) return u.reason;
    this.unready.delete(cli);
    return undefined;
  }

  // ---- `delegate` ------------------------------------------------------------------------------

  /**
   * How a side AI (delegate child, reviewer) of chat `s` is decided: as `s` in Ask mode, one level only.
   * What the user can change while it runs is read live from `s`, since a copy taken when the side AI
   * started would keep the old value: Stop and the turn's card generation (T-205), the permission mode,
   * a remote turn, the rules, and the chat's taint (T-209). A rule saved from the side AI's card goes to `s`,
   * so the chat uses it at once; the side AI's own taint stays its own (it never taints `s` through here).
   * `child`: its own Stop counts as the chat's does.
   */
  sideView(s: Session, id: string, child?: Child): Session {
    const view: Session = { ...s, mode: "ask", delegateOf: id, toolNames: new Map(), delegates: { ...MAX_DELEGATES_PER_TURN }, children: new Set() };
    let tainted = s.tainted; // the parent never goes back to untainted while a side AI runs; kept latched anyway
    return Object.defineProperties(view, {
      aborted: { get: () => s.aborted || Boolean(child?.stopped), enumerable: true },
      cardGen: { get: () => s.cardGen + (child?.stopped ? 1 : 0), enumerable: true },
      permMode: { get: () => s.permMode, enumerable: true },
      remoteTurn: { get: () => s.remoteTurn, enumerable: true },
      rules: { get: () => s.rules, set: (r: RuleSet) => void (s.rules = r), enumerable: true },
      tainted: { get: () => tainted || s.tainted, set: (v: boolean) => void (tainted = v), enumerable: true },
    });
  }

  /** At the gate, before the user sees a card: why the AI of the chat may not start this on its own now (T-414). */
  refusesSelf(s: Session, call: ToolCall): string | undefined {
    const no = selfRefusal(call.args, this.m.roles, { manual: s.permMode === "manual", nested: call.parentCallId !== undefined });
    return no ?? (call.args.asked === "self" ? this.tooMany(s, "research") : undefined);
  }

  /** Why chat `s` cannot hand over one more. */
  private tooMany(s: Session, role: RoleId): string | undefined {
    const max = MAX_DELEGATES_PER_TURN[role];
    if (s.delegates[role] >= max) {
      return role === "review"
        ? `already ${max} reviews for this user message (at most ${max} review rounds). Do not call delegate again; finish with what you have and tell the user.`
        : `already ${max} research tasks for this user message. Do not hand over more: read the rest yourself.`;
    }
    if (role === "research" && (this.children.get(s.id) ?? []).filter((c) => c.role === role).length >= MAX_RESEARCH_AT_ONCE) return `${MAX_RESEARCH_AT_ONCE} research tasks are running, no more at once. Wait for their answers, or read this yourself.`;
    return undefined;
  }

  /** `delegate` tool of chat `s`: check, log, run a fresh read-only child, return its answer as data. `own`: the AI that calls. */
  async delegate(s: Session, raw: Record<string, unknown>, own: string): Promise<{ text: string; isError?: boolean; untrusted?: boolean }> {
    const { ais } = this.m;
    const to = this.targets.take(s.id, raw, own);
    if (!to) return { text: "this is not the call that was allowed, so nothing was started. Call delegate again.", isError: true };
    const a = parseDelegateArgs(raw, ais.ids(), own, to);
    if ("error" in a) return { text: a.error, isError: true };
    // An AI known not to run now is refused at once, with why (T-173); it does not use up a delegation.
    const why = ais.get(a.cli) ? this.notReady(a.cli) : undefined;
    if (why) return { text: notReadyText(ais.name(a.cli), why, this.m.quotaUntil(a.cli), false, a.picked, a.self), isError: true };
    const full = this.tooMany(s, a.role);
    if (full) return { text: full, isError: true };
    s.delegates[a.role] += 1;
    const id = randomUUID().slice(0, 8);
    const started = Date.now();
    const child: Child = { at: { id, cli: a.cli, goal: a.goal.slice(0, 500), since: started }, role: a.role, leave: () => {}, log: new ChildLog() };
    const left = new Promise<never>((_, reject) => (child.leave = reject));
    left.catch(() => {}); // stopped before anybody waits
    this.children.set(s.id, [...(this.children.get(s.id) ?? []), child]);
    this.tell(s);
    await this.m.chatNow(s, { type: "dispatch", id, cli: a.cli, permission: a.permission, goal: child.at.goal, role: a.role, ...(a.model ? { model: a.model } : {}), ...(a.self ? { asked: "self" as const } : {}) });
    this.m.track(this.m.audit.append({ session: s.id, kind: "dispatch", detail: { id, cli: a.cli, permission: a.permission, scope: a.scope, role: a.role, ...(a.model ? { model: a.model } : {}), ...(a.self ? { asked: "self" } : {}) } }));
    let answer: string;
    let ok = false;
    /** The child took in content from outside. */
    let outside = false;
    const work = async () => {
      const prompt = childPrompt(a, seesDiff(a) ? await workspaceDiff(s.cwd, a.scope) : undefined);
      if (child.stopped) throw new Error(STOPPED_TEXT); // before its CLI was started
      const view = this.sideView(s, id, child);
      /**
       * Ask mode, no core tools, no questions to the user. Its tool calls are decided as the parent chat (same id, permission
       * mode, rules and clients), so its permission cards appear in the parent's chat.
       */
      const decide = async (call: ToolCall): Promise<Decision> => {
        if (call.kind === "question") return { action: "deny", reason: "you cannot ask the user; write the question and your assumption in your answer." };
        if (call.kind === "agent" && call.name === "delegate") return { action: "deny", reason: "delegated work cannot delegate again (one level only)." };
        const d = await this.m.decide(view, call, a.cli);
        // Allowed, and stopped while that was written down.
        return d.action !== "deny" && view.aborted ? { action: "deny", reason: STOPPED_REASON, interrupt: true } : d;
      };
      const { cli, model, effort, picked } = a;
      return this.runSide(s, { cli, id, prompt, ...(model ? { model } : {}), ...(effort ? { effort } : {}), ...(picked ? { picked } : {}), systemAppend: a.role === "research" ? RESEARCH_SYSTEM : CHILD_SYSTEM, maxTurns: CHILD_MAX_TURNS, abortable: true, decide, taint: () => void (view.tainted = outside = true), child });
    };
    const late = a.self ? setTimeout(() => this.halt(s, child, "late", new Error(SIDE_TIMEOUT)), this.m.selfMs ?? SELF_MS) : undefined;
    try {
      answer = await Promise.race([left, work()]);
      ok = true;
    } catch (e) {
      answer = e instanceof Error ? e.message : String(e);
    }
    clearTimeout(late);
    if (this.m.open(s.id) !== s) return { text: STOPPED_TEXT, isError: true }; // closed: nothing is written any more, its log may be gone
    const stopped = !ok && child.stopped === "user";
    if (!ok && child.stopped === "turn") answer = "the turn it worked for broke off";
    this.forget(s, child, { id, how: ok ? "finished" : stopped ? "stopped" : "failed", ...(ok || stopped ? {} : { why: answer.slice(0, 300) }) });
    const ms = Date.now() - started;
    await this.m.chatNow(s, { type: "dispatch_end", id, ok, ms, summary: answer.slice(0, 300), ...(stopped ? { stopped: true as const } : {}) });
    this.m.track(this.m.audit.append({ session: s.id, kind: "dispatch_end", detail: { id, ok, ms, ...(stopped ? { stopped } : {}) } }));
    // What came from outside is in the answer, and may be in the error of an AI; 5ilence's own words never taint the chat.
    const untrusted = outside && (ok || !child.stopped) ? { untrusted: true } : {};
    if (ok) return { text: wrapResult(a.cli, id, answer), ...untrusted };
    return { text: answer === STOPPED_BY_USER ? answer : `delegate ${id} failed: ${answer}${a.self ? `. ${ON_YOUR_OWN}` : a.picked ? `. ${KEEP_PICK}` : ""}`, isError: true, ...untrusted };
  }

  // ---- the children, for the user --------------------------------------------------------------

  /** Those of chat `id` that run. */
  running(id: string): ChildAi[] {
    const waits = this.waitingIn(this.m.open(id));
    return (this.children.get(id) ?? []).map((c) => ({ ...c.at, ...(waits.has(c.at.id) ? { waiting: true as const } : {}) }));
  }

  private waitingIn(s: Session | undefined): Set<string | undefined> {
    return new Set(s ? [...s.pending.values()].map((p) => p.event.child) : []);
  }

  private tell(s: Session, ended?: ChildEnd): void {
    const children = this.running(s.id);
    this.toldWaiting.set(s.id, children.filter((c) => c.waiting).map((c) => c.id).join());
    if (!children.length) this.toldWaiting.delete(s.id);
    this.m.emit(s, { type: "children", children, ...(ended ? { ended } : {}) });
  }

  /** A card came or went: tell it when it is one of a child. `s` may be a child's view of the chat. */
  noteCards(s: Session): void {
    const all = this.children.get(s.id);
    if (!all) return;
    const waits = this.waitingIn(s);
    const now = all.filter((c) => waits.has(c.at.id)).map((c) => c.at.id).join();
    if (now !== (this.toldWaiting.get(s.id) ?? "")) this.tell(s);
  }

  private forget(s: Session, child: Child, ended: ChildEnd): void {
    const all = this.children.get(s.id);
    if (!all?.includes(child)) return; // its chat was closed
    const left = all.filter((c) => c !== child);
    if (left.length) this.children.set(s.id, left);
    else this.children.delete(s.id);
    this.tell(s, ended);
  }

  private note(s: Session, child: Child, ev: BackendEvent): void {
    if (!this.children.get(s.id)?.includes(child)) return;
    const event = child.log.add(ev);
    if (event) this.m.emit(s, { type: "child_event", id: child.at.id, event });
  }

  /** `session.child`: a child that runs and what it did so far; events after `seq` are newer. `child: null`: it is over. */
  read(params: unknown): { child: ChildAi | null; events: ChildEvent[]; cut?: true; seq: number } {
    const p = obj(params);
    const chat = str(p.session_id) ?? "";
    const child = this.children.get(chat)?.find((c) => c.at.id === p.id);
    const seq = this.m.seq();
    if (!child) return { child: null, events: [], seq };
    return { child: this.running(chat).find((c) => c.id === child.at.id)!, events: child.log.all(), ...(child.log.cut ? { cut: true } : {}), seq };
  }

  /** `session.stop_child`: the user stops one child; its chat goes on and is told. `ok: false`: it was over already. */
  stopOne(params: unknown): { ok: boolean } {
    const p = obj(params);
    const s = this.m.open(str(p.session_id) ?? "");
    const child = s && this.children.get(s.id)?.find((c) => c.at.id === p.id);
    if (!s || !child) return { ok: false };
    if (child.stopped) return { ok: true };
    this.m.track(this.m.audit.append({ session: s.id, kind: "delegate.stop", detail: { id: child.at.id, cli: child.at.cli } }));
    this.halt(s, child, "user", new Error(STOPPED_BY_USER));
    return { ok: true };
  }

  /** Ends one child: its cards go, its next call is refused, and the AI of the chat goes on with `err`. */
  private halt(s: Session, child: Child, why: "user" | "late", err: Error): void {
    if (child.stopped) return;
    child.stopped = why;
    this.m.denyChild(s, child.at.id);
    child.leave(err);
    for (const r of s.children) if (r.child === child) r.stop(err);
  }

  // ---- ends of a chat --------------------------------------------------------------------------

  /** Stop of the chat, all that runs beside it included. */
  abort(s: Session): void {
    for (const c of this.children.get(s.id) ?? []) c.stopped = "user";
    for (const r of s.children) r.abort();
  }

  /** The turn of the chat's AI ended: one that broke off will not take the answers of its children. */
  turnEnded(s: Session, stop: string): void {
    if (stop === "completed" || !this.children.has(s.id)) return;
    for (const c of this.children.get(s.id)!) c.stopped ??= "turn";
    for (const r of s.children) if (r.child) r.abort();
  }

  /** The chat is closed. Nothing is written about its children: its log may be deleted next. */
  closed(s: Session): void {
    this.targets.forget(s.id);
    const had = this.children.get(s.id);
    for (const c of had ?? []) c.stopped ??= "turn";
    this.children.delete(s.id);
    for (const r of s.children) r.drop();
    if (had) this.tell(s);
  }

  // ---- one side run ----------------------------------------------------------------------------

  /**
   * One-off session of `o.cli` beside chat `s` (Ask mode, no core tools): send `o.prompt`, resolve with
   * its last answer when the turn completes. Used by `delegate`, the automatic review and `session.summarize`.
   */
  runSide(s: Session, o: SideOptions): Promise<string> {
    const { m } = this;
    const backend = m.ais.get(o.cli);
    if (!backend) return Promise.reject(new Error(`backend ${o.cli} is not available`));
    const { prompt, id } = o;
    return new Promise<string>((resolve, reject) => {
      const release = this.hold(o.cli);
      let last = "";
      let failure = "";
      let quota = false;
      let login = false;
      let handle: SessionHandle | undefined;
      let settled = false;
      let stopped = false;
      /** Its calls the core decided (true: refused), and its commands. */
      const decided = new Map<string, boolean>();
      const commands = new Map<string, Record<string, unknown>>();
      /** What a call gave came from outside. A refused one gave nothing, unless it ran all the same. A command nobody decided and that does more than read may have fetched a page. */
      const fromOutside = (ev: Extract<BackendEvent, { type: "tool.end" }>): boolean => {
        const refused = decided.get(ev.callId);
        if (ev.untrusted) return !refused || ev.ok;
        const command = commands.get(ev.callId);
        return refused === undefined && command !== undefined && !onlyReads(classify("shell", command, { workspace: s.cwd, tainted: false, mcpReadOnly: false }));
      };
      let turnOver = () => {};
      const turn = new Promise<void>((r) => (turnOver = r));
      const timer = o.timeoutMs ? setTimeout(() => end(new Error(SIDE_TIMEOUT)), o.timeoutMs) : undefined;
      /** Whoever waits for the answer goes on. */
      const settle = (err?: Error) => {
        if (settled) return;
        settled = true;
        if (timer) clearTimeout(timer);
        // Its adapter does not vouch for what it read. Only now: tainted while it runs, it could not even run `git status`.
        if (handle && !m.ais.can(o.cli, "tellsOutside")) o.taint();
        // Not installed / not logged in: the next side task skips this CLI for a while (T-173).
        if (err instanceof SideFailure) this.notNow(o.cli, err.reason);
        else if (!err) this.ready(o.cli);
        if (err) reject(err);
        else resolve(last);
      };
      let closing: Promise<void> | undefined;
      /** It counts as running until its CLI is gone. One that never comes up must not hold up an account switch for ever, but is waited for, or its process would stay. */
      const close = () =>
        (closing ??= (async () => {
          const late = setTimeout(release, START_MS);
          const h = handle ?? (await started.catch(() => undefined));
          if (h) await within(h.close(), CLOSE_MS);
          clearTimeout(late);
          s.children.delete(run);
          release();
        })());
      const end = (err?: Error) => {
        if (m.quitting()) return; // the hand-off stays open, `backfill` closes it as lost
        settle(err);
        void close();
      };
      const run: SideRun = {
        ...(o.child ? { child: o.child } : {}),
        abort: () => {
          if (o.abortable) stopped = true;
          void handle?.interrupt().catch(() => {});
        },
        stop: (err) => {
          stopped = true;
          settle(err);
          void (async () => {
            // An ACP agent answers `interrupt` before it is done.
            if (handle) await within(Promise.all([handle.interrupt(), turn]), STOP_CHILD_MS);
            await close();
          })();
        },
        drop: () => {
          // A summary has a client waiting for it. A child or a review has nobody left, and must write nothing into the closed chat.
          if (!o.abortable) settle(new Error("the chat was closed"));
          settled = true;
          if (timer) clearTimeout(timer);
          void close();
        },
        close: async (opts) => (handle ?? (await started.catch(() => undefined)))?.close(opts),
      };
      s.children.add(run);
      // Nobody was asked about the files of this AI yet when it is not the chat's own: without an approval it runs without them.
      const approved = m.loadsConfig(s, o.cli) ? m.configApproved(s, o.cli) : Promise.resolve(false);
      const mayRun = (ok: boolean): Backend => {
        m.watchedOnly(s, o.cli);
        if (!ok && !m.repoFiles(o.cli)) throw m.notAllowedHere(o.cli, s);
        return backend;
      };
      const started = approved.then((ok) =>
        mayRun(ok).start(
          {
            sessionId: `${s.id}~${id}`,
            cwd: s.cwd,
            mode: "ask",
            // A reviewer, or the AI of a role, runs the model it was picked with (T-133, T-413). Otherwise the chat's model names a
            // model of its own backend; another CLI uses its own default.
            ...(o.model || o.picked ? { ...(o.model ? { model: o.model } : {}), ...(o.effort ? { effort: o.effort } : {}) } : s.model && o.cli === s.backend ? { model: s.model } : {}),
            systemAppend: o.systemAppend,
            limits: { maxTurns: o.maxTurns },
            ...(ok ? { repoConfigOk: () => m.configApproved(s, o.cli) } : { projectConfig: false }),
          },
          {
            decide: async (call) => {
              const d = await o.decide(call);
              decided.set(call.callId, d.action === "deny");
              return d;
            },
            unasked: (calls, how, off) => m.unasked(s, calls, o.cli, how, off),
            emit: (ev) => {
              if (m.quitting()) return;
              if (o.child && !settled) this.note(s, o.child, ev);
              if (ev.type === "message" && ev.role === "assistant") {
                const t = assistantText(ev.content);
                if (t) last = t;
              } else if (ev.type === "error") {
                failure = ev.message;
                if (ev.code === "auth_required") login = true;
              }
              else if (ev.type === "tool.start") {
                if (ev.name === "shell") commands.set(ev.callId, ev.args);
              }
              // Outside content read by the side AI tightens its own later shell calls (T-162), and goes to its chat with its answer (T-414).
              else if (ev.type === "tool.end") {
                if (fromOutside(ev)) o.taint();
              }
              else if (ev.type === "quota") {
                // The Studio keeps which AI is out of quota for the whole app (T-103.7), side runs included.
                m.emit(s, quotaEvent(o.cli, ev));
                m.noteQuota(o.cli, ev);
                if (ev.status === "exhausted") quota = true;
              }
              // Out of quota fails even when the CLI ends the turn as completed (its text is the quota notice).
              else if (ev.type === "turn.end") {
                turnOver();
                end(
                  quota
                    ? new Error(SIDE_QUOTA)
                    : login && ev.stop !== "completed"
                      ? new SideFailure("login", failure)
                      : ev.stop === "completed"
                        ? undefined
                        : new Error(failure || `the other AI stopped (${ev.stop})`),
                );
              }
            },
          },
        ),
      );
      started
        .then(async (h) => {
          handle = h;
          if (m.quitting()) return void h.close({ quit: true }).catch(() => {});
          if (settled) return; // `close` waits for it
          // Stop pressed while this CLI was starting: there was nothing to interrupt.
          if (o.abortable && (stopped || s.aborted)) return end(new Error(STOPPED_TEXT));
          await h.send({ text: prompt });
        })
        .catch((e) => {
          const err = e instanceof Error ? e : new Error(String(e));
          // A CLI that is not installed throws `CliNotFoundError` from `start` (T-173); agy signed out refuses to
          // open a session (T-270).
          if (err instanceof OutOfQuota) {
            m.spent(s, o.cli, err);
            return end(new Error(SIDE_QUOTA));
          }
          const known = m.startError(s, o.cli, err);
          end(known?.code === "auth_required" ? new SideFailure("login", known.detail) : (err as { code?: unknown }).code === "backend_not_found" ? new SideFailure("not_installed", err.message) : err);
        });
    });
  }
}

const STOPPED_TEXT = "the other AI was stopped";
