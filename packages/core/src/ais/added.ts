// The AIs the user added by the command that starts them (T-367.6): `<core data>/ais.json`. One that was seen to ask before it acts
// (`check.ts`) is among the backends; any other is only known by its name, so nothing else in the core has to ask whether it may be used.
//
// An AI in Bypass can write to that file. So the core keeps a mark of each answer in the audit, and an answer without its mark counts as
// none. Spec: docs/adapters/acp.md → Thêm, kiểm, bỏ.
import { createHash, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { type AcpProcess, badCommand, type BadCommand, type FileStamp, findProgram } from "../backends/acp/command.js";
import { type AcpAi, AcpBackend, type AcpBackendOptions } from "../backends/acp/index.js";
import type { Backend } from "../backends/types.js";
import { retry } from "../store/retry.js";
import { secretArgs } from "../risk/secretArgs.js";
import type { AuditEvent, AuditLog } from "../store/audit.js";
import { redact } from "../store/redact.js";
import { checkAi, type CheckResult, type CheckStep, type Seen } from "./check.js";

export type AiErrorCode = "invalid" | "name_taken" | BadCommand | "not_found" | "secret" | "not_there" | "busy" | "stale" | "stopped" | "not_checked" | "locked";

/** A refusal the user can do something about. */
export class AiError extends Error {
  constructor(
    readonly code: AiErrorCode,
    message: string,
  ) {
    super(message);
  }
}

type Checked = Omit<CheckResult, "mode"> & { at: string; files: FileStamp[]; /** The user knows what `needsYes` is about. */ accepted?: true };

/** It reads files without asking, or was not seen to ask for web pages because it says that it cannot open any. */
const needsYes = (c: Checked): boolean => c.result === "reads" || c.noFetch === true;

interface Entry {
  id: string;
  name: string;
  command: string;
  args: string[];
  /** The mode it was checked in. */
  mode?: string;
  check?: Checked;
  /** Why an answer from before does not count any more. */
  again?: string;
}

interface Known {
  id: string;
  name: string;
}

/** One added AI for Studio; copy of `AddedAi` in packages/protocol, which says what each field means. */
export interface AddedAi extends Known {
  command: string;
  args: string[];
  usable: boolean;
  checking?: true;
  again?: string;
  mode?: string;
  check?: Omit<Checked, "files">;
}

export interface AddedAisOptions {
  dataDir: string;
  audit: AuditLog;
  /** Those the core can talk to: usable ones are put in here. */
  backends: Record<string, Backend | undefined>;
  /** Does a chat run a turn with it now? */
  busy: (id: string) => boolean;
  /** Ends its processes in the open chats. */
  close: (id: string) => Promise<void>;
  /** The list is another one now. */
  changed: (id: string) => void;
  /** Its open chats must not go on with the process they have. */
  replaced: (id: string) => void;
  /** Tests: a fake process, short times. */
  start?: (ai: AcpAi, cwd: string) => AcpProcess;
  acp?: Omit<AcpBackendOptions, "start">;
  times?: { stepMs?: number; allMs?: number };
}

const ID = /^acp-[a-z0-9](?:[a-z0-9-]{0,48}[a-z0-9])?$/;
const MAX_AIS = 20;
const isText = (v: unknown, max: number): v is string => typeof v === "string" && v.length <= max && !/[\0\r\n]/.test(v);

const WHY_NOT: Record<BadCommand, string> = {
  package_tool: "this tool runs what the repository has under that name first, or loads the program anew each time. Install the AI and give its own command",
  shell: "a shell looks for the program itself, and may find one of the repository. Give the command of the AI itself",
  relative: "a path from the current folder is a file of the repository. Give the name of the program or its full path",
  script: "give the full path of the script, right after options that load nothing",
};

/** `Gemini CLI` → `acp-gemini-cli`. */
function idFrom(name: string, taken: ReadonlySet<string>): string {
  const plain = name.replace(/đ/gi, "d").normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40).replace(/-+$/, "") || "ai";
  for (let n = 1; ; n++) {
    const id = `acp-${plain}${n > 1 ? `-${n}` : ""}`;
    if (!taken.has(id)) return id;
  }
}

/** A flag and its value as two arguments: only the flag says that the value is a key, so the two are looked at together. */
const flagValues = (args: string[]): Array<Record<string, string>> =>
  args.flatMap((a, i) => {
    const flag = /^--?([\w.-]+)$/.exec(a)?.[1];
    const value = args[i + 1];
    return flag && value !== undefined && !value.startsWith("-") ? [{ [/^key$/i.test(flag) ? "access-key" : flag]: value }] : [];
  });

const sameContent = (a: FileStamp[], b: FileStamp[] = []): boolean => a.length === b.length && a.every((f, i) => f.path === b[i]!.path && f.hash === b[i]!.hash);

/** Stands in the audit for an answer: what was started, and what came out. */
const markOf = ({ id, command, args, mode, check }: Entry): string => createHash("sha256").update(JSON.stringify([id, command, args, mode ?? null, check ?? null])).digest("hex");

/** What the audit says of added AIs: every id there ever was with the mark of the last word on it, and those that have a tool for web pages (`ai.web`). */
function marksIn(audit: Buffer): { marks: Map<string, string | undefined>; web: Set<string> } {
  const marks = new Map<string, string | undefined>();
  const web = new Set<string>();
  for (let i = audit.indexOf('"kind":"ai.'); i >= 0; i = audit.indexOf('"kind":"ai.', i + 1)) {
    const end = audit.indexOf(10, i);
    try {
      const e = JSON.parse(audit.toString("utf8", audit.lastIndexOf(10, i) + 1, end < 0 ? audit.length : end)) as AuditEvent;
      const { id, mark } = (e.detail ?? {}) as { id?: unknown; mark?: unknown };
      // The kind of the event itself: a call may have one in its arguments.
      if (e.kind === "ai.web" && typeof id === "string") web.add(id); // no word on its answer
      else if (/^ai\./.test(e.kind) && typeof id === "string") marks.set(id, typeof mark === "string" ? mark : undefined);
    } catch {
      /* a line cut short */
    }
  }
  return { marks, web };
}

/** What the file holds, without what the core did not write that way. */
function parse(text: string): { ais: Entry[]; gone: Known[] } {
  const j = JSON.parse(text) as { ais?: unknown; gone?: unknown };
  const list = (v: unknown) => (Array.isArray(v) ? (v as Array<Record<string, unknown> | null>) : []).filter((x): x is Record<string, unknown> => typeof x?.id === "string" && ID.test(x.id) && isText(x.name, 60));
  const seen = new Set<string>();
  const once = (x: { id?: unknown }) => !seen.has(x.id as string) && Boolean(seen.add(x.id as string));
  const ais = list(j.ais).filter((x) => isText(x.command, 1000) && Array.isArray(x.args) && x.args.every((a) => isText(a, 2000)) && once(x)) as unknown as Entry[];
  return { ais, gone: (list(j.gone).filter(once) as unknown as Known[]).map(({ id, name }) => ({ id, name })) };
}

export class AddedAis {
  private readonly file: string;
  private ais: Entry[] = [];
  /** Removed ones: their chats still say whose they were, and their ids are in saved rules, so nobody else gets them. */
  private gone: Known[] = [];
  /** Seen to have a tool for web pages, or to act without asking in a chat: never again believed that it has none (T-367.11). */
  private web = new Set<string>();
  private readonly checks = new Map<string, { stop: AbortController; done: Promise<void> }>();
  private queue: Promise<unknown> = Promise.resolve();
  /** The file is there and cannot be read: nothing is written over it. */
  private locked = false;

  /** Reads the list at once: a chat of an added AI may be the first thing somebody asks for. */
  constructor(private readonly o: AddedAisOptions) {
    this.file = path.join(o.dataDir, "ais.json");
    let text: string;
    try {
      text = readFileSync(this.file, "utf8");
    } catch (e) {
      this.locked = (e as NodeJS.ErrnoException).code !== "ENOENT";
      if (this.locked) console.warn(`[core] added AIs: ${(e as Error).message}`);
      return;
    }
    try {
      Object.assign(this, parse(text));
    } catch {
      // Put aside before anything is written over it.
      console.warn("[core] added AIs: ais.json cannot be read; it is kept as ais.json.old");
      this.queue = retry(() => rename(this.file, `${this.file}.old`)).catch(() => {});
      return;
    }
    if (!this.ais.length) return;
    let marks = new Map<string, string | undefined>();
    try {
      ({ marks, web: this.web } = marksIn(readFileSync(o.audit.file)));
    } catch {
      /* no audit, no marks */
    }
    for (const a of this.ais) {
      if (!a.check) continue;
      if (marks.get(a.id) === markOf(a)) this.use(a);
      else this.forget(a, "the answer of its last check was not written by 5ilence");
    }
  }

  // ---- for the rest of the core ----------------------------------------------------------------

  /** Also of one that is gone. */
  name(id: string): string | undefined {
    return (this.ais.find((a) => a.id === id) ?? this.gone.find((a) => a.id === id))?.name;
  }

  /** Known by name and not to be used: not checked, or removed. */
  unavailable(): Known[] {
    return [...this.ais.filter((a) => !this.o.backends[a.id]), ...this.gone].map(({ id, name }) => ({ id, name }));
  }

  /** Why `id` cannot be used; undefined for one that was never added. */
  whyNot(id: string): string | undefined {
    const a = this.ais.find((x) => x.id === id);
    if (a) return a.again ?? `${a.name} was not seen to ask before it acts: check it in Settings, or pick another AI.`;
    const name = this.name(id);
    return name === undefined ? undefined : `${name} is no longer in 5ilence: pick another AI.`;
  }

  /** For Studio. */
  view(): AddedAi[] {
    return this.ais.map((a) => this.viewOf(a));
  }

  private viewOf({ id, name, command, args, mode, check, again }: Entry): AddedAi {
    const { files: _f, ...shown } = check ?? { files: [] };
    return { id, name, command, args, usable: this.o.backends[id] !== undefined, ...(this.checks.has(id) ? { checking: true } : {}), ...(again ? { again } : {}), ...(mode === undefined ? {} : { mode }), ...(check ? { check: shown as Omit<Checked, "files"> } : {}) };
  }

  // ---- what the user does ----------------------------------------------------------------------

  /** Starts nothing: that is `check`. `replaces`: an AI that cannot be used, removed once the new one is found in order. */
  add(input: { name: unknown; command: unknown; args: unknown; replaces?: unknown }): Promise<AddedAi> {
    return this.serial(async () => {
      const old = input.replaces === undefined ? undefined : this.entry(String(input.replaces));
      const inUse = () => old && (this.o.backends[old.id] !== undefined || this.checks.has(old.id));
      if (inUse()) throw new AiError("busy", `${old!.name} is in use or being checked`);
      const name = typeof input.name === "string" ? input.name.trim() : "";
      const command = typeof input.command === "string" ? input.command.trim() : "";
      const args = input.args ?? [];
      if (!name || !isText(name, 60)) throw new AiError("invalid", "the name must be 1 to 60 characters on one line");
      if (!command || !isText(command, 1000) || !Array.isArray(args) || args.length > 50 || !args.every((a) => isText(a, 2000))) throw new AiError("invalid", "the command must be one program, and its arguments a list of texts on one line each");
      const same = (x: string | undefined) => x?.toLowerCase() === name.toLowerCase();
      if (this.ais.some((a) => a !== old && same(a.name)) || Object.values(this.o.backends).some((b) => same(b?.info.name))) throw new AiError("name_taken", `there is an AI called ${name} already`);
      if (!old && this.ais.length >= MAX_AIS) throw new AiError("invalid", `there are ${MAX_AIS} added AIs already: remove one first`);
      // Not said again: what stands before the program may be a key.
      if (/^(?:\$env:)?[A-Za-z_]\w*=/i.test(command)) throw new AiError("secret", "the command must begin with the program: set a variable in Windows, not in front of the command");
      const bad = badCommand(command, args as string[]);
      if (bad) throw new AiError(bad, `\`${command}\` cannot be used: ${WHY_NOT[bad]}.`);
      // The command is kept as it is and shown in Settings.
      if (secretArgs([{ args }, ...flagValues(args as string[])]).length) throw new AiError("secret", "an argument looks like a key: set it as an environment variable, or sign in with the AI's own command");
      if (!(await findProgram(command, this.o.acp?.env))) throw new AiError("not_found", `there is no program \`${command}\` in PATH`);
      const used = [...marksIn(await readFile(this.o.audit.file).catch(() => Buffer.alloc(0))).marks.keys(), ...Object.keys(this.o.backends), ...this.ais.map((a) => a.id), ...this.gone.map((a) => a.id)];
      const entry: Entry = { id: idFrom(name, new Set(used)), name, command, args: args as string[] };
      if (inUse()) throw new AiError("busy", `${old!.name} is being checked`);
      if (old && !this.ais.includes(old)) throw new AiError("not_there", "there is no such added AI");
      const { ais, gone } = this;
      // At once: nobody starts a check of the old one any more.
      this.ais = [...ais.filter((a) => a !== old), entry];
      if (old) this.gone = [...gone, { id: old.id, name: old.name }];
      try {
        await this.log("ai.add", entry.id);
        if (old) await this.log("ai.remove", old.id);
        await this.write();
      } catch (e) {
        this.ais = this.ais.flatMap((a) => (a !== entry ? [a] : old ? [old] : []));
        this.gone = this.gone.filter((g) => g.id !== old?.id);
        throw e;
      }
      this.o.changed(entry.id);
      return this.viewOf(entry);
    });
  }

  /** Gives the AI its small tasks (minutes, and some of its quota). Whoever asks meanwhile gets the same answer. */
  check(id: string, onStep?: (mode: string | undefined, step: CheckStep) => void): Promise<AddedAi> {
    const a = this.entry(id);
    const running = this.checks.get(id);
    if (running) return running.done.then(() => this.viewOf(a));
    const stop = new AbortController();
    const done = this.runCheck(a, stop.signal, onStep).finally(() => {
      this.checks.delete(id);
      this.o.changed(id);
    });
    this.checks.set(id, { stop, done });
    this.o.changed(id);
    return done.then(() => this.viewOf(a));
  }

  /** Done once nothing of the check runs any more: the next one can begin. What it saw against the AI still counts. */
  async cancelCheck(id: string): Promise<void> {
    this.entry(id);
    const check = this.checks.get(id);
    check?.stop.abort();
    await check?.done.catch(() => undefined);
  }

  private async runCheck(a: Entry, signal: AbortSignal, onStep?: (mode: string | undefined, step: CheckStep) => void): Promise<void> {
    const { id, name, command, args } = a;
    // The answer in force. What speaks against it counts at once: the check may take minutes more, or never come to its end.
    const was = { mode: a.mode, result: a.check?.result, noFetch: a.check?.noFetch };
    let against = false;
    const onSeen = (at: string | undefined, what: Seen) => {
      if (!this.ais.includes(a)) return;
      if (what === "web") this.hasWeb(id);
      // Also one the user has not agreed to yet: they may do so while the check runs.
      if (against || (a.check?.result !== "ok" && a.check?.result !== "reads") || !(what === "web" ? was.noFetch : at === was.mode && (what !== "reads" || was.result === "ok"))) return;
      against = true;
      this.suspend(a, `${name} ${what === "web" ? "has a tool that opens web pages, though it said it had none" : what === "differs" ? "ran another command than the one it had asked for" : "did something without asking"} when it was checked again: it is not used until a check finds it in order.`);
    };
    const { files, mode, ...res } = await checkAi({ id, name, command, args }, this.acpOptions(a), { signal, onSeen, hasWeb: this.web.has(id), ...(onStep ? { onStep } : {}), ...this.o.times }).catch((e: unknown) => {
      if (signal.aborted) throw new AiError("stopped", `the check of ${name} was stopped`);
      throw e;
    });
    return this.serial(async () => {
      if (signal.aborted || !this.ais.includes(a)) throw new AiError("stopped", `the check of ${name} was stopped`);
      const cut = ["login", "quota", "timeout"].includes(res.why ?? "");
      if (cut && this.o.backends[id] && sameContent(files, a.check?.files)) throw new AiError("not_checked", `${name} could not be checked now (${res.why}), so its last answer still counts.${res.detail ? ` ${res.detail}` : ""}`);
      if (mode === undefined) delete a.mode;
      else a.mode = mode;
      a.check = { ...res, at: new Date().toISOString(), files };
      // One that came to no answer says less than what the AI did before.
      if (res.result !== "unknown" || res.why === "differs") delete a.again;
      await this.settle(a, "ai.check", { result: res.result, version: res.version, ...(mode === undefined ? {} : { mode }), ...(res.unsafe ? { unsafe: res.unsafe } : {}), ...(res.why ? { why: res.why } : {}), ...(res.noFetch ? { noFetch: true } : {}) });
    });
  }

  /** The user read the warning of the check of `at` (`needsYes`). */
  accept(id: string, at: string): Promise<AddedAi> {
    return this.serial(async () => {
      const a = this.entry(id);
      if (!a.check || !needsYes(a.check) || a.check.at !== at || (a.check.noFetch && this.web.has(id))) throw new AiError("stale", `${a.name} was checked again since: look at the new answer`);
      if (!a.check.accepted) {
        a.check.accepted = true;
        await this.settle(a, "ai.accept", {});
      }
      this.o.changed(id);
      return this.viewOf(a);
    });
  }

  /** Not in the middle of a turn. Its chats stay, and go on with another AI. */
  async remove(id: string): Promise<void> {
    const a = this.entry(id);
    if (this.o.busy(id)) throw new AiError("busy", `${a.name} is working in a chat: stop it first`);
    // At once, before anybody starts it again.
    this.ais = this.ais.filter((x) => x !== a);
    this.gone.push({ id, name: a.name });
    this.drop(id, `${a.name} is no longer in 5ilence.`);
    const closing = this.o.close(id);
    const check = this.checks.get(id);
    check?.stop.abort();
    await check?.done.catch(() => undefined);
    await closing;
    await this.serial(async () => {
      await this.log("ai.remove", id);
      await this.write();
    });
    this.o.changed(id);
  }

  /** Ends the checks under way, with all they started. */
  async shutdown(): Promise<void> {
    const all = [...this.checks.values()];
    for (const c of all) c.stop.abort();
    await Promise.all(all.map((c) => c.done.catch(() => undefined)));
    await this.queue;
  }

  // ---- inside ----------------------------------------------------------------------------------

  private entry(id: string): Entry {
    const a = this.ais.find((x) => x.id === id);
    if (!a) throw new AiError("not_there", "there is no such added AI");
    return a;
  }

  private acpOptions(a: Entry): AcpBackendOptions {
    const { start, acp } = this.o;
    return { ...acp, ...(start ? { start: (cwd) => start(a, cwd) } : {}) };
  }

  /** The answer of `a` is a new one: written down, then in force. Without its mark it would not count after a restart, so it does not now. */
  private async settle(a: Entry, kind: string, detail: Record<string, unknown>): Promise<void> {
    try {
      await this.log(kind, a.id, { ...detail, mark: markOf(a) });
      await this.write();
    } catch (e) {
      this.forget(a, "the answer of its last check could not be saved");
      this.drop(a.id, a.again!);
      throw e;
    }
    // Removed while it was written.
    if (this.ais.includes(a) && this.mayUse(a)) this.use(a);
    else this.drop(a.id, `${a.name} was checked again, and may not be used now: look at it in Settings.`);
    this.o.replaced(a.id);
  }

  private mayUse({ id, check }: Entry): boolean {
    return check !== undefined && (check.result === "ok" || check.result === "reads") && (!needsYes(check) || check.accepted === true) && !(check.noFetch && this.web.has(id));
  }

  /** From here on it can be picked. */
  private use(a: Entry): void {
    const { check } = a;
    if (!check || !this.mayUse(a)) return;
    const { id, name, command, args, mode } = a;
    const backend: AcpBackend = new AcpBackend(
      { id, name, command, args, ...(mode === undefined ? {} : { mode }) },
      { ...this.acpOptions(a), checked: { files: check.files, version: check.version }, ...(check.result === "reads" ? { readsUnasked: true } : {}), ...(check.noFetch ? { webUnchecked: true } : {}), onOff: (why, breach) => this.off(a, backend, why, breach) },
    );
    this.o.backends[id] = backend;
  }

  /** It cannot be picked, and what still runs of it gets no yes any more. */
  private drop(id: string, why: string): void {
    const b = this.o.backends[id];
    delete this.o.backends[id];
    if (b instanceof AcpBackend) b.retire(why);
  }

  private forget(a: Entry, why: string): void {
    delete a.check;
    delete a.mode;
    a.again = `${a.name} has to be checked again: ${why}.`;
  }

  /** It acted without asking, or is not what was checked: at once, and for good. */
  private off(a: Entry, backend: AcpBackend, why: string, breach: boolean): void {
    // Of an older start only what it did counts, not what it was.
    if (!this.ais.includes(a) || (!breach && this.o.backends[a.id] !== backend)) return;
    if (breach) {
      // The check under way began before this was known.
      this.checks.get(a.id)?.stop.abort();
      this.hasWeb(a.id);
    }
    this.suspend(a, why);
  }

  /** Its word that it cannot open web pages counts for nothing from now on. */
  private hasWeb(id: string): void {
    if (this.web.has(id)) return;
    this.web.add(id);
    void this.serial(() => this.log("ai.web", id)).catch((e: unknown) => console.warn(`[core] added AIs: ${e instanceof Error ? e.message : String(e)}`));
  }

  /** Its answer does not count any more, from now on and after a restart. */
  private suspend(a: Entry, why: string): void {
    this.drop(a.id, why);
    this.o.replaced(a.id);
    delete a.check;
    delete a.mode;
    a.again = redact(why);
    // Its mark is not the last word on it any more, whatever becomes of the file.
    void this.serial(async () => {
      await this.log("ai.off", a.id);
      await this.write();
    }).catch((e: unknown) => console.warn(`[core] added AIs: ${e instanceof Error ? e.message : String(e)}`));
    this.o.changed(a.id);
  }

  /** Not the name nor the command: a key typed into the wrong field would stay in the audit. */
  private log(kind: string, id: string, detail: Record<string, unknown> = {}): Promise<void> {
    return this.o.audit.append({ session: "", kind, detail: { id, ...detail } });
  }

  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.queue.then(fn, fn);
    this.queue = run.catch(() => undefined);
    return run;
  }

  private async write(): Promise<void> {
    if (this.locked) throw new AiError("locked", "ais.json cannot be read, so nothing is written over it: see the log of the core");
    const tmp = `${this.file}.${randomBytes(4).toString("hex")}.tmp`;
    await mkdir(this.o.dataDir, { recursive: true });
    try {
      await writeFile(tmp, `${JSON.stringify({ version: 1, ais: this.ais, gone: this.gone }, null, 2)}\n`, { mode: 0o600 });
      await retry(() => rename(tmp, this.file));
    } catch (e) {
      await rm(tmp, { force: true }).catch(() => undefined);
      throw e;
    }
  }
}
