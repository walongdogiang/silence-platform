// AIs that run beside a chat: the children of `delegate`, reviewers, the summarizer. What they need of the session manager,
// which owns the chats, comes in as `SideHost`. The children of a chat are shown under it, with what they do, and can be
// stopped one by one (T-372.7): `children`, `child_event`, `session.child`, `session.stop_child`.
import { randomUUID } from "node:crypto";
import type { AiList } from "../ais/list.js";
import { OutOfQuota, type Backend, type BackendEvent, type Decision, type Effort, type SessionHandle, type ToolCall } from "../backends/types.js";
import { CHILD_SYSTEM, childPrompt, MAX_DELEGATES_PER_TURN, MAX_RESEARCH_AT_ONCE, parseDelegateArgs, RESEARCH_SYSTEM, seesDiff, STOPPED_BY_USER, workspaceDiff, wrapResult } from "../delegate/delegate.js";
import { RefusedCalls } from "../delegate/refused.js";
import { ON_YOUR_OWN, type RoleId, type Roles, selfRefusal, Targets, withTarget } from "../delegate/roles.js";
import type { Unasked, UnaskedHow } from "../permissions/unasked.js";
import type { RepoFiles } from "../repoConfig/review.js";
import type { AuditLog } from "../store/audit.js";
import type { ChatBody } from "../store/chatLog.js";
import { ChildLog, type ChildEvent } from "./childLog.js";
import { CLOSE_MS, obj, STOPPED_REASON, str, within } from "./common.js";
import type { ClientEvent, Session } from "./manager.js";
import { assistantText } from "./oneCall.js";
import type { AccountsInUse, On, OnOrCli } from "./inUse.js";

/** `runSide` failures the automatic review tells apart (T-103.8). */
export const SIDE_TIMEOUT = "the other AI took too long";
export const SIDE_QUOTA = "the other AI is out of quota";
/** Why a CLI cannot run a side task (T-173): remembered for UNREADY_HOLD_MS so the next one is skipped. */
export type Unready = "not_installed" | "login" | "verify";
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
      : why === "verify"
        ? `${name} needs its account verified first${forUser ? "" : " (the user must do that)"}`
      : why === "login"
        ? `${name} is not logged in${forUser ? "" : " (the user must log in to it)"}`
        : `${name} is not installed${forUser ? "" : " (the user must install it)"}`;
  if (forUser) return `${what}. Pick another AI.`;
  if (self) return `${what}; it was not started. ${ON_YOUR_OWN}`;
  if (picked) return `${what}; it was not started. ${KEEP_PICK}`;
  return `${what}; it was not started. Use another AI or do the task yourself, and tell the user.`;
}

export function quotaEvent({ cli, account }: On, ev: Extract<BackendEvent, { type: "quota" }>): ClientEvent {
  return {
    type: "quota",
    cli,
    account,
    status: ev.status,
    ...(typeof ev.resetsAt === "number" ? { resets_at: ev.resetsAt } : {}),
    ...(typeof ev.utilization === "number" ? { utilization: ev.utilization } : {}),
    ...(typeof ev.window === "string" ? { window: ev.window } : {}),
  };
}

/** Same shape as in packages/protocol: a child of `delegate` that runs. `since` in ms. */
export interface ChildAi {
  id: string;
  cli: string;
  goal: string;
  since: number;
}
/** How a child ended. `why`: of one that failed. */
export interface ChildEnd {
  id: string;
  how: "finished" | "stopped" | "failed";
  why?: string;
}

/** A child of `delegate`, from the call to its answer. */
interface Child {
  readonly at: ChildAi;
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
  /** Its CLI is up: from now on what comes back may be its own words. */
  started?: () => void;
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
  unasked(s: Session, calls: ToolCall[], cli: string, how?: UnaskedHow, off?: boolean): Unasked;
  inUse: AccountsInUse;
  /** The account an AI beside the chat runs on (`ChatAccounts.beside`). */
  beside(s: Session, cli: string): On;
  outOfQuota(x: On): boolean;
  quotaUntil(x: On): number | undefined;
  noteQuota(x: On, ev: Extract<BackendEvent, { type: "quota" }>): void;
  spent(s: Session, x: On, e: OutOfQuota): void;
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
  /** CLIs found not installed, and accounts (`AccountsInUse.key`) not logged in, by a side run → why and until when (T-173, T-418.3). */
  private readonly unready = new Map<string, { reason: Unready; until: number }>();
  /** Children that run, by chat id, oldest first. */
  private readonly children = new Map<string, Child[]>();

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

  busyWith(cli: string, account?: string): number {
    return this.busy.get(account ? `${cli}:${account}` : cli) ?? 0;
  }

  /** `cli` runs something beside the chats until the returned function is called, on `account` when its chat chose one. */
  hold(cli: string, account?: string): () => void {
    const keys = account ? [cli, `${cli}:${account}`] : [cli];
    const add = (n: number) => keys.forEach((k) => this.busy.set(k, Math.max(0, (this.busy.get(k) ?? 0) + n)));
    add(1);
    let held = true;
    return () => {
      if (held) add(-1);
      held = false;
    };
  }

  /** It runs again; or it does not, and the next side task skips it for a while (T-173). */
  ready(x: OnOrCli): void {
    if (this.m.inUse.former(x)) return;
    this.unready.delete(this.m.inUse.on(x).cli);
    this.unready.delete(this.m.inUse.key(x));
  }
  notNow(x: OnOrCli, reason: Unready): void {
    if (this.m.inUse.former(x)) return;
    this.unready.set(reason === "not_installed" ? this.m.inUse.on(x).cli : this.m.inUse.key(x), { reason, until: Date.now() + UNREADY_HOLD_MS });
  }

  /** Why it cannot take a side task now (T-173): out of quota, or recently not installed / not logged in. */
  notReady(x: OnOrCli): Unready | "quota" | undefined {
    const on = this.m.inUse.on(x);
    if (this.m.outOfQuota(on)) return "quota";
    for (const key of [on.cli, this.m.inUse.key(on)]) {
      const u = this.unready.get(key);
      if (u && u.until > Date.now()) return u.reason;
      this.unready.delete(key);
    }
    return undefined;
  }

  // ---- `delegate` ------------------------------------------------------------------------------

  /**
   * How a side AI (delegate child, reviewer) of chat `s` is decided: as `s` in Ask mode, one level only.
   * What the user can change while it runs is read live from `s`, since a copy taken when the side AI
   * started would keep the old value: Stop (T-205), the permission mode, a remote turn, the rules, and the
   * chat's taint (T-209). The side AI's own taint stays its own (it never taints `s` through here). It has no
   * cards: `refused` collects what would have needed one (T-416).
   * `child`: its own Stop counts as the chat's does.
   */
  sideView(s: Session, id: string, child?: Child): Session {
    const view: Session = { ...s, mode: "ask", delegateOf: id, refused: new RefusedCalls(), toolNames: new Map(), delegates: { ...MAX_DELEGATES_PER_TURN }, children: new Set() };
    let tainted = s.tainted; // the parent never goes back to untainted while a side AI runs; kept latched anyway
    return Object.defineProperties(view, {
      aborted: { get: () => s.aborted || Boolean(child?.stopped), enumerable: true },
      permMode: { get: () => s.permMode, enumerable: true },
      remoteTurn: { get: () => s.remoteTurn, enumerable: true },
      rules: { get: () => s.rules, enumerable: true },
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
    const on = this.m.beside(s, a.cli);
    const why = ais.get(a.cli) ? this.notReady(on) : undefined;
    if (why) return { text: notReadyText(ais.name(a.cli), why, this.m.quotaUntil(on), false, a.picked, a.self), isError: true };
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
    let view: Session | undefined;
    let ran = false;
    const work = async () => {
      const prompt = childPrompt(a, seesDiff(a) ? await workspaceDiff(s.cwd, a.scope) : undefined);
      if (child.stopped) throw new Error(STOPPED_TEXT); // before its CLI was started
      const seen = (view = this.sideView(s, id, child));
      /**
       * Ask mode, no core tools, no questions to the user. Its tool calls are decided as the parent chat (same id, permission
       * mode and rules), but what would need the user is refused: the AI of the chat is told with the answer (T-416).
       */
      const decide = async (call: ToolCall): Promise<Decision> => {
        if (call.kind === "question") return { action: "deny", reason: "you cannot ask the user; write the question and your assumption in your answer." };
        if (call.kind === "agent" && call.name === "delegate") return { action: "deny", reason: "delegated work cannot delegate again (one level only)." };
        const d = await this.m.decide(seen, call, a.cli);
        // Allowed, and stopped while that was written down.
        return d.action !== "deny" && seen.aborted ? { action: "deny", reason: STOPPED_REASON, interrupt: true } : d;
      };
      const { cli, model, effort, picked } = a;
      return this.runSide(s, { cli, id, prompt, ...(model ? { model } : {}), ...(effort ? { effort } : {}), ...(picked ? { picked } : {}), systemAppend: a.role === "research" ? RESEARCH_SYSTEM : CHILD_SYSTEM, maxTurns: CHILD_MAX_TURNS, abortable: true, decide, taint: () => void (seen.tainted = true), started: () => void (ran = true), child });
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
    // An AI whose adapter does not vouch for what it read counts only here: tainted while it ran, it could not even run `git status`.
    const untrusted = (view?.tainted || (ran && !ais.can(a.cli, "tellsOutside"))) && (ok || !child.stopped) ? { untrusted: true } : {};
    const refused = view?.refused?.text();
    if (ok) return { text: wrapResult(a.cli, id, answer, refused), ...untrusted };
    if (answer === STOPPED_BY_USER) return { text: answer, isError: true };
    const failed = `delegate ${id} failed: ${answer}${a.self ? `. ${ON_YOUR_OWN}` : a.picked ? `. ${KEEP_PICK}` : ""}`;
    // A stop gives 5ilence's own words only, as `untrusted` says above.
    return { text: refused && !child.stopped ? `${failed}\n\n${wrapResult(a.cli, id, "", refused)}` : failed, isError: true, ...untrusted };
  }

  // ---- the children, for the user --------------------------------------------------------------

  /** Those of chat `id` that run. */
  running(id: string): ChildAi[] {
    return (this.children.get(id) ?? []).map((c) => ({ ...c.at }));
  }

  private tell(s: Session, ended?: ChildEnd): void {
    const children = this.running(s.id);
    this.m.emit(s, { type: "children", children, ...(ended ? { ended } : {}) });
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

  /** Ends one child: its next call is refused, and the AI of the chat goes on with `err`. */
  private halt(s: Session, child: Child, why: "user" | "late", err: Error): void {
    if (child.stopped) return;
    child.stopped = why;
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
      // The chat's own AI goes on its account; another one on that in use (T-418.2).
      const account = o.cli === s.backend ? s.accounts.get(o.cli) : undefined;
      const release = this.hold(o.cli, account);
      // Read each time: a start that waits for a switch in Settings runs on the new account. From then on `hold` keeps it.
      const since = m.inUse.person(o.cli);
      const on = (): On => ({ cli: o.cli, account: account ?? m.inUse.of(o.cli), since });
      let last = "";
      let failure = "";
      let quota = false;
      let unready: Unready | undefined;
      let handle: SessionHandle | undefined;
      let settled = false;
      let stopped = false;
      /** Its calls that the core refused: they gave nothing, though their adapter may name them as outside content. */
      const refused = new Set<string>();
      let turnOver = () => {};
      const turn = new Promise<void>((r) => (turnOver = r));
      const timer = o.timeoutMs ? setTimeout(() => end(new Error(SIDE_TIMEOUT)), o.timeoutMs) : undefined;
      /** Whoever waits for the answer goes on. */
      const settle = (err?: Error) => {
        if (settled) return;
        settled = true;
        if (timer) clearTimeout(timer);
        // Not installed / not logged in: the next side task skips this CLI for a while (T-173).
        if (err instanceof SideFailure) this.notNow(on(), err.reason);
        else if (!err) this.ready(on());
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
            beside: true,
            ...(account ? { account } : {}),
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
              if (d.action === "deny") refused.add(call.callId);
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
                if (ev.code === "auth_required") unready = "login";
                if (ev.code === "verify_required") unready = "verify";
              }
              // Outside content read by the side AI tightens its own later shell calls (T-162), and goes to its chat with its answer (T-414).
              else if (ev.type === "tool.end" && ev.untrusted && (ev.ok || !refused.has(ev.callId))) o.taint();
              else if (ev.type === "quota") {
                // The Studio keeps which AI is out of quota for the whole app (T-103.7), side runs included.
                m.emit(s, quotaEvent(on(), ev));
                m.noteQuota(on(), ev);
                if (ev.status === "exhausted") quota = true;
              }
              // Out of quota fails even when the CLI ends the turn as completed (its text is the quota notice).
              else if (ev.type === "turn.end") {
                turnOver();
                end(
                  quota
                    ? new Error(SIDE_QUOTA)
                    : unready && ev.stop !== "completed"
                      ? new SideFailure(unready, failure)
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
          o.started?.();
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
            m.spent(s, on(), err);
            return end(new Error(SIDE_QUOTA));
          }
          const known = m.startError(s, o.cli, err);
          end(known?.code === "auth_required" ? new SideFailure("login", known.detail) : known?.code === "verify_required" ? new SideFailure("verify", known.detail) : (err as { code?: unknown }).code === "backend_not_found" ? new SideFailure("not_installed", err.message) : err);
        });
    });
  }
}

const STOPPED_TEXT = "the other AI was stopped";
