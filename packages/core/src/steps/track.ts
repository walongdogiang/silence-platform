// What the core measures of the steps an AI says it works through (T-396): how long each took and what was done in it. The AI names the steps
// and says where it is; this is not its word but what 5ilence saw.
import path from "node:path";
import { redact } from "../store/redact.js";
import type { StepList } from "./steps.js";

/** Kept per step: enough to see what it was about. */
export const MAX_SHOWN = 20;
const MAX_TEXT = 160;

export interface StepWork {
  /** Time in this step without the time it waited for the user; the current one runs on from `since` (epoch ms). */
  ms: number;
  since?: number;
  /** Files it wrote, below the chat's folder where they are in it. */
  files: string[];
  /** Commands that ended; `ok` missing: it was started in the background, and how it ended comes later (`background` event). */
  commands: Array<{ text: string; ok?: boolean }>;
}

/** The `steps` event and what a client that comes later gets. `work`: per step, null = it was never in it. */
export type StepsView = StepList & { work: Array<StepWork | null> };

interface Call {
  id: string;
  files: string[];
  command?: string;
  ok?: boolean;
  background?: boolean;
}
interface Step {
  ms: number;
  calls: Call[];
}

export class StepTrack {
  private told: StepList | undefined;
  private work: Array<Step | undefined> = [];
  /** When the current step went on; missing: it waits for the user, or nothing runs. */
  private since: number | undefined;
  private waits = false;
  /** Calls after the last `update_steps` was announced and before it ran: they came in one message with it, so they are the new step's. */
  private beside: Call[] | null = null;
  private readonly calls = new Map<string, Call>();
  /** Calls the user or a rule said no to. They end like a failed one, but nothing ran. */
  private readonly denied = new Set<string>();

  constructor(
    /** The chat's folder: it can move to a worktree within the turn. */
    private readonly cwd: () => string,
    private readonly now: () => number = Date.now,
  ) {}

  get list(): StepList | undefined {
    return this.told;
  }

  /** An `update_steps` call was announced. */
  announce(): void {
    this.beside ??= [];
  }

  /** That call ended. If it set no list (refused, or told only after it ran), the calls beside it belong to the step it is on. */
  settle(): void {
    const beside = this.beside;
    this.beside = null;
    if (beside && this.told) this.at(this.told.current)?.calls.push(...beside);
  }

  set(next: StepList): StepsView {
    const was = this.told;
    this.stop();
    if (was && was.steps.join("\n") !== next.steps.join("\n")) {
      // A new plan: a step that kept its words keeps what was done in it. Two with the same words are two steps.
      const old = this.work;
      const taken = new Set<number>();
      this.work = next.steps.map((s) => {
        const i = was.steps.findIndex((w, k) => w === s && !taken.has(k));
        taken.add(i);
        return old[i];
      });
    }
    const beside = this.beside ?? [];
    this.beside = null;
    this.told = next;
    if (next.current < next.steps.length) {
      const step = this.enter(next.current);
      step.calls.push(...beside);
    } else if (was) this.at(was.current)?.calls.push(...beside);
    this.go();
    return this.view()!;
  }

  toolStart(id: string, name: string, args: Record<string, unknown>): void {
    const files = name === "write" || name === "edit" ? [args.path, ...(Array.isArray(args.paths) ? args.paths : [])].filter((p): p is string => typeof p === "string" && p !== "").map((p) => this.shown(p)) : [];
    const command = (name === "shell" || name === "proc_start") && typeof args.command === "string" ? clip(redact(args.command.replace(/\s+/g, " ").trim())) : undefined;
    if (!files.length && !command) return;
    const call: Call = { id, files, ...(command ? { command } : {}) };
    this.calls.set(id, call);
    if (this.beside) this.beside.push(call);
    else if (this.told) this.at(this.told.current)?.calls.push(call);
  }

  toolEnd(id: string, ok: boolean, background = false): void {
    const call = this.calls.get(id);
    if (call) Object.assign(call, { ok, background });
  }

  refused(id: string): void {
    this.denied.add(id);
  }

  /** A card of the user's is open, or none is any more. The view when that stops or starts the clock, for the clients. */
  waiting(on: boolean): StepsView | undefined {
    if (on === this.waits) return undefined;
    if (on) this.stop();
    this.waits = on;
    if (!on) this.go();
    return this.view();
  }

  /** The turn is over: the last step stops too. */
  end(): StepsView | undefined {
    this.stop();
    this.settle();
    return this.view();
  }

  view(): StepsView | undefined {
    if (!this.told) return undefined;
    const list = this.told;
    return {
      ...list,
      work: list.steps.map((_s, i) => {
        const w = this.work[i];
        if (!w) return null;
        // Only what was seen to end: Codex and the ACP agents tell of a call before the user is asked for it.
        const files = [...new Set(w.calls.filter((c) => c.ok && !this.denied.has(c.id)).flatMap((c) => c.files))].slice(0, MAX_SHOWN);
        const commands = w.calls.flatMap((c) => (c.command && c.ok !== undefined && !this.denied.has(c.id) ? [{ text: c.command, ...(c.background ? {} : { ok: c.ok }) }] : [])).slice(-MAX_SHOWN);
        return { ms: w.ms, ...(i === list.current && this.since !== undefined ? { since: this.since } : {}), files, commands };
      }),
    };
  }

  private at(i: number): Step | undefined {
    return this.work[i];
  }

  private enter(i: number): Step {
    return (this.work[i] ??= { ms: 0, calls: [] });
  }

  private stop(): void {
    const step = this.told && this.at(this.told.current);
    if (step && this.since !== undefined) step.ms += this.now() - this.since;
    this.since = undefined;
  }

  private go(): void {
    if (this.told && this.at(this.told.current) && !this.waits) this.since = this.now();
  }

  private shown(p: string): string {
    const rel = path.relative(this.cwd(), path.resolve(this.cwd(), p));
    return (rel && !rel.startsWith("..") && !path.isAbsolute(rel) ? rel : p).replaceAll("\\", "/");
  }
}

const clip = (t: string) => (t.length > MAX_TEXT ? `${t.slice(0, MAX_TEXT - 1)}…` : t);
