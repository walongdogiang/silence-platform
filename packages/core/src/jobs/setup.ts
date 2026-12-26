// Getting the sandbox ready from Studio (T-286): put it up or repair it, and sign an AI in inside it. Only for the user who
// pressed a button there; nothing in the core calls this by itself, and the phone cannot (docs/security/permissions.md → Sandbox).
// One of them at a time, and never next to a job: both hold the sandbox like a job does (`alone` of the runner).
import { readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import path from "node:path";
import { StringDecoder } from "node:string_decoder";
import type { AuditLog } from "../store/audit.js";
import { AI_NAME, type JobCli } from "./ai.js";
import { exitText, type Procs } from "./proc.js";
import type { JobProxy } from "./proxy.js";
import { readableDirs, type Sandbox, SandboxError } from "./sandbox.js";
import { SIGN_IN, signIn } from "./signIn.js";
import { syncTools, type ToolSources } from "./tools.js";
import type { SetupEnd, SetupNow, SetupState } from "./types.js";

interface Place {
  procs: Procs;
  sandbox: Sandbox;
  userDir: string;
}

export interface SetupHost {
  /** Hold the sandbox while `work` runs; throws when a job has it. */
  alone: (place: Place, work: (proxy: JobProxy) => Promise<void>, hosts: readonly string[]) => Promise<void>;
  /** The sandbox, installed or not; throws when there is no program for it. */
  place: () => Place;
  /** That program's path, to be shown before Windows asks about it. */
  program: () => string | null;
  /** The record folder of the sandbox. */
  userDir: () => string;
  tools: () => ToolSources;
  audit: AuditLog;
  /** Tests. */
  limits?: { totalMs?: number; linkMs?: number; followMs?: number; silentMs?: number };
}

/** The installer writes at least every 3 s while it walks a drive, but one step took 51 s without a word on a real PC. */
const SILENT_MS = 3 * 60_000;

type Event = { event?: unknown; step?: unknown; place?: unknown; seen?: unknown; text?: unknown };
type End = Pick<SetupEnd, "ok" | "reason" | "detail">;
/** `running`: refused, because another installation is at work. */
type Heard = Omit<End, "reason"> & { reason?: End["reason"] | "running" };

/**
 * The progress file of an installation that is still at work. The administrator's side writes it and goes on when the
 * program that asked for it, or all of Studio, is gone.
 */
export function installUnderWay(userDir: string, silentMs = SILENT_MS): string | null {
  try {
    for (const name of readdirSync(userDir).filter((f) => /^progress-\d+\.jsonl$/.test(f))) {
      const file = path.join(userDir, name);
      if (Date.now() - statSync(file).mtimeMs < silentMs && !readFileSync(file, "utf8").split("\n").some((l) => isOver(parse(l)))) return file;
    }
  } catch {
    /* never installed here */
  }
  return null;
}

function parse(line: string): Event | null {
  try {
    const e: unknown = JSON.parse(line);
    return typeof e === "object" && e !== null ? (e as Event) : null;
  } catch {
    return null;
  }
}
const ended = ({ reason, ...end }: Heard): End => ({ ...end, ...(reason ? { reason: reason === "running" ? "failed" : reason } : {}) });
const isOver = (e: Event | null): boolean => e?.event === "done" || e?.event === "failed";

export class SandboxSetup {
  private now: SetupNow | null = null;
  private last: SetupEnd | null = null;
  private readonly watchers = new Set<(method: string, params?: unknown) => void>();
  /** Ends what runs now, as called off by the user. */
  private callOff?: () => void;
  private quitting = false;

  constructor(private readonly host: SetupHost) {}

  /** `notify` gets `sandbox.changed` from now on. */
  state(notify?: (method: string, params?: unknown) => void): SetupState {
    if (notify) this.watchers.add(notify);
    this.rejoin();
    return { now: this.now, last: this.last, program: this.host.program() };
  }

  /** What holds the sandbox now, in words; `null`: nothing of this. */
  busy(): string | null {
    this.rejoin();
    if (!this.now) return null;
    return this.now.kind === "install" ? "the sandbox is being installed" : `you are signing in to ${AI_NAME[this.now.cli!]} in the sandbox`;
  }

  /** Put the sandbox up, go on with an installation that was cut off, or repair it. Answers once it began. */
  install(): Promise<SetupState> {
    if (this.rejoin()) return Promise.resolve(this.state());
    const place = this.host.place();
    return this.begin({ kind: "install" }, place, [], () => this.runInstall(place));
  }

  /** Sign this AI in inside the sandbox. Answers once it began; the page to open comes with `sandbox.changed`. */
  signIn(cli: JobCli): Promise<SetupState> {
    const place = this.host.place();
    return this.begin({ kind: "sign_in", cli }, place, SIGN_IN[cli].hosts, async (proxy) => {
      let calledOff = false;
      this.callOff = () => {
        calledOff = true;
        place.procs.killAll();
      };
      const unlessOff = () => {
        if (calledOff) throw new Error("called off");
      };
      try {
        // Nothing left over from a job may listen where the browser comes back to.
        await place.sandbox.stop();
        unlessOff();
        await syncTools(place.sandbox.tools, this.host.tools(), cli);
        unlessOff();
        const end = await signIn(cli, place.sandbox, proxy.env, (url) => !calledOff && this.set({ ...this.now!, url }), this.host.limits, () => calledOff);
        unlessOff();
        return end;
      } catch (e) {
        if (calledOff) return { ok: false, reason: "cancelled" };
        throw e;
      } finally {
        this.callOff = undefined;
      }
    });
  }

  /** Call a sign-in off. An installation cannot be: its administrator side is not ours to end. */
  cancel(): { cancelled: boolean } {
    const { callOff } = this;
    callOff?.();
    return { cancelled: callOff !== undefined };
  }

  /** Studio quits. An installation goes on by itself; the next core finds it again. */
  shutdown(): void {
    this.quitting = true;
    this.callOff?.();
  }

  /** `work` with the sandbox held. Clients hear of its end only when the sandbox is free again: they look at once. */
  private begin(now: Pick<SetupNow, "kind" | "cli">, place: Place, hosts: readonly string[], work: (proxy: JobProxy) => Promise<End>): Promise<SetupState> {
    if (this.quitting) return Promise.reject(new Error("5ilence is closing"));
    return new Promise((ok, no) => {
      let began = false;
      let end: End = { ok: false, reason: "failed" };
      const run = this.host.alone(
        place,
        async (proxy) => {
          // Another Studio began an installation in the meantime.
          if (this.now) throw new Error(this.busy()!);
          began = true;
          this.last = null;
          this.set({ ...now, started_at: new Date().toISOString() });
          this.note("start");
          ok(this.state());
          try {
            end = await work(proxy);
          } catch (e) {
            end = { ok: false, reason: e instanceof SandboxError ? "sandbox" : "failed", detail: e instanceof Error ? e.message : String(e) };
          }
        },
        hosts,
      );
      run.then(
        () => this.finish(end),
        (e: unknown) => (began ? this.finish(end) : no(e)),
      );
    });
  }

  private set(now: SetupNow | null): void {
    this.now = now;
    if (!this.quitting) for (const tell of this.watchers) tell("sandbox.changed", { now: this.now, last: this.last, program: this.host.program() } satisfies SetupState);
  }

  private finish(end: End): void {
    if (this.quitting) return;
    const { kind, cli } = this.now!;
    this.last = { kind, ...(cli ? { cli } : {}), at: new Date().toISOString(), ...end };
    this.note(end.ok ? "done" : "failed", end.reason);
    this.set(null);
  }

  /** Never the page or the program's words: the page's address belongs to one sign-in. */
  private note(step: string, reason?: string): void {
    const { kind, cli } = this.now!;
    void this.host.audit.append({ session: "", kind: `sandbox.${kind}`, detail: { step, ...(cli ? { cli } : {}), ...(reason ? { reason } : {}) } }).catch(() => undefined);
  }

  // ---- the installation --------------------------------------------------------------------

  private async runInstall(place: Place): Promise<End> {
    const dirs = [...new Set([...readableDirs(place.userDir), place.sandbox.gitDir])].filter((d) => statSync(d, { throwIfNoEntry: false })?.isDirectory());
    const child = place.procs.sandbox(["install", ...dirs.flatMap((d) => ["--read", d])]);
    let end: Heard | undefined;
    let [began, stderr] = [false, ""];
    const lines = new Lines((e) => {
      began = true;
      end = this.heard(e) ?? end;
    });
    child.stdout?.on("data", (d: Buffer) => lines.add(d));
    child.stderr?.on("data", (d: Buffer) => (stderr = (stderr + d.toString("utf8")).slice(-4000)));
    child.stdin?.on("error", () => {});
    child.stdin?.end();
    // No time limit: a big drive takes as long as it takes, and it cannot be ended from here.
    const code = await new Promise<number | null>((ok) => {
      child.on("error", (e) => ((stderr += e.message), ok(null)));
      child.on("close", ok);
    });
    if (code === 0) return { ok: true };
    if (end && end.reason !== "running") return ended(end);
    // Another one is at work, or only the side that asked is gone.
    const other = began ? installUnderWay(place.userDir, this.host.limits?.silentMs) : null;
    if (other) return this.follow(other);
    if (began) return end ? ended(end) : { ok: false, reason: "interrupted" };
    const why = stderr.trim().replace(/^silence-sandbox: /, "").slice(0, 600);
    // ERROR_CANCELLED: the answer to the Windows prompt was no.
    return /0x800704C7/i.test(why) ? { ok: false, reason: "refused" } : { ok: false, reason: "failed", detail: why || exitText(code) };
  }

  /** One line of progress; its end, when it is the last. */
  private heard(e: Event): Heard | undefined {
    const text = typeof e.text === "string" ? e.text.slice(0, 600) : "";
    if (e.event === "done") return { ok: true };
    if (e.event === "failed") return { ok: false, reason: /another stop, clean or install is at work/.test(text) ? "running" : /another Windows account/.test(text) ? "other_account" : "failed", detail: text };
    const { place: _p, seen: _s, ...now } = this.now!;
    if (e.event === "step" && typeof e.step === "string") this.set({ ...now, step: e.step });
    else if (e.event === "walk" && typeof e.place === "string" && typeof e.seen === "number") this.set({ ...now, place: e.place, seen: e.seen });
    return undefined;
  }

  /** An installation that outlived its Studio, or that another one began: show it instead of beginning a second. */
  private rejoin(): boolean {
    if (this.now) return this.now.kind === "install";
    if (this.quitting) return false;
    const file = installUnderWay(this.host.userDir(), this.host.limits?.silentMs);
    if (!file) return false;
    this.last = null;
    this.set({ kind: "install", started_at: new Date(statSync(file, { throwIfNoEntry: false })?.birthtimeMs ?? Date.now()).toISOString() });
    void this.follow(file)
      .catch((): End => ({ ok: false, reason: "interrupted" })) // its file went while it was read
      .then((end) => this.finish(end));
    return true;
  }

  private async follow(file: string): Promise<End> {
    let end: Heard | undefined;
    let at = 0;
    const lines = new Lines((e) => (end = this.heard(e) ?? end));
    while (!this.quitting) {
      const stat = statSync(file, { throwIfNoEntry: false });
      // The Studio that began it took the file away: what came of it, the next look at the sandbox tells.
      if (!stat) break;
      const all = readFileSync(file);
      lines.add(all.subarray(at));
      at = all.length;
      if (end) {
        rmSync(file, { force: true });
        return ended(end);
      }
      if (Date.now() - stat.mtimeMs > (this.host.limits?.silentMs ?? SILENT_MS)) break;
      await new Promise((r) => setTimeout(r, this.host.limits?.followMs ?? 1000).unref());
    }
    return { ok: false, reason: "interrupted" };
  }
}

/** JSON lines out of pieces. */
class Lines {
  private rest = "";
  private readonly text = new StringDecoder("utf8");
  constructor(private readonly each: (e: Event) => void) {}
  add(d: Buffer): void {
    const lines = (this.rest + this.text.write(d)).split("\n");
    this.rest = lines.pop()!;
    for (const l of lines) {
      const e = parse(l);
      if (e) this.each(e);
    }
  }
}
