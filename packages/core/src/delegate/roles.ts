// Which AI does which kind of handed-over work (T-413, ADR 0007 Decision 8): `<dataDir>/roles.json`, set in Studio only, read by
// `delegate`. It lies in the core's data and not in `~/.silence`, because an AI may not write here (`risk/classify.ts` → `inCoreData`):
// the table says which company gets to see the code.
import { readFileSync } from "node:fs";
import { mkdir, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Effort } from "../backends/types.js";
import { retry } from "../store/retry.js";

/** `review`: looks at a change when the user asks for it; `research`: finds something out. Same names in packages/protocol (`RoleId`). */
export const ROLES = ["review", "research"] as const;
export type RoleId = (typeof ROLES)[number];
export const isRole = (v: unknown): v is RoleId => ROLES.includes(v as RoleId);

/** No `model` / `effort`: the AI's own default. */
export interface RolePick {
  cli: string;
  model?: string;
  effort?: Effort;
  /** `research` only (T-414): the AI of a chat may hand reading to it without being asked. */
  auto?: boolean;
}
export type RoleTable = Partial<Record<RoleId, RolePick>>;
/** `broken`: the file cannot be read, so no role has an AI of its own until it can be, or until one is set. */
export interface RolesView {
  roles: RoleTable;
  broken?: true;
}

const EFFORTS: readonly unknown[] = ["low", "medium", "high", "xhigh", "max"];
const MAX_NAME = 200;
const isName = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= MAX_NAME && v === v.trim();

/** A valid pick, or null. `auto` is what Studio calls the default. */
export function parsePick(raw: unknown): RolePick | null {
  const { cli, model, effort, auto } = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  if (!isName(cli)) return null;
  if (model !== undefined && model !== "" && !isName(model)) return null;
  if (effort !== undefined && effort !== "auto" && !EFFORTS.includes(effort)) return null;
  if (auto !== undefined && typeof auto !== "boolean") return null;
  return { cli, ...(model && model !== "auto" ? { model: model as string } : {}), ...(effort && effort !== "auto" ? { effort: effort as Effort } : {}), ...(auto !== undefined ? { auto } : {}) };
}

function parse(text: string): RoleTable {
  const raw = JSON.parse(text) as unknown;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("not a table of roles");
  const out: RoleTable = {};
  for (const role of ROLES) {
    const v = (raw as Record<string, unknown>)[role];
    if (v === undefined) continue;
    const pick = parsePick(v);
    if (!pick) throw new Error(`role ${role} has no AI`);
    out[role] = pick;
  }
  return out;
}

export class Roles {
  private readonly file: string;
  /** null: cannot be read; tried again whenever it is asked for (a virus scanner lets go of it). */
  private table: RoleTable | null = null;
  private chain: Promise<unknown> = Promise.resolve();

  constructor(dataDir: string) {
    this.file = path.join(dataDir, "roles.json");
  }

  private read(): RoleTable | null {
    if (this.table) return this.table;
    try {
      this.table = parse(readFileSync(this.file, "utf8"));
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") this.table = {};
    }
    return this.table;
  }

  /** The AI of a role; undefined: the user picked none, or that cannot be known. Then the work stays with the chat's own AI. */
  get(role: RoleId): RolePick | undefined {
    return this.read()?.[role];
  }

  /** May the AI of a chat hand over reading on its own? Only to an AI the user picked for that. */
  auto(): boolean {
    return this.get("research")?.auto === true;
  }

  view(): RolesView {
    const t = this.read();
    return t ? { roles: { ...t } } : { roles: {}, broken: true };
  }

  /**
   * `null`: the chat's own AI again. A table that cannot be read starts anew. What takes time to find out about the pick is done in `find`, in line
   * with the other calls: of two choices the later one stays, or the code would go to an AI the user no longer sees picked.
   * Without `auto`, that stays as it was for the same AI; another AI starts with it off, since it says who gets code without being asked.
   */
  set(role: RoleId, find: RolePick | null | (() => Promise<RolePick>)): Promise<void> {
    const run = this.chain.then(async () => {
      const found = typeof find === "function" ? await find() : find;
      const { [role]: old, ...rest } = this.read() ?? {};
      const { auto = old?.cli === found?.cli && old?.auto === true, ...who } = found ?? {};
      const pick = found && { ...(who as RolePick), ...(auto && role === "research" ? { auto } : {}) };
      const next: RoleTable = pick ? { ...rest, [role]: pick } : rest;
      await mkdir(path.dirname(this.file), { recursive: true });
      const tmp = `${this.file}.${process.pid}.tmp`;
      await writeFile(tmp, `${JSON.stringify(next, null, 2)}\n`, { mode: 0o600, flush: true });
      await retry(() => rename(tmp, this.file));
      this.table = next;
    });
    this.chain = run.catch(() => undefined);
    return run;
  }
}

/** For the AI of a chat, when what it started on its own does not come to anything: the user did not ask for it and may be away. */
export const ON_YOUR_OWN = "Read what you need yourself and go on. Do not hand it to another AI, and do not ask the user about it.";

/** Who gets a task. `picked`: from the user's table, so a missing model is that AI's default, not the model of the chat. */
export interface Target extends Omit<RolePick, "auto"> {
  role: RoleId;
  picked?: true;
  /** The AI of the chat started this on its own (T-414). */
  self?: true;
}

/**
 * The AI that gets a `delegate` call: the one it names, else the one of its role, else the one that asks (`own`). One that is named and is also
 * the one of the role runs as the user set it. Asked once for each call (`Targets`).
 */
export function resolveTarget(args: Record<string, unknown>, own: string, roles: Pick<Roles, "get">, manual = false): Target {
  const role = isRole(args.role) ? args.role : "review";
  const { auto, ...pick }: Partial<RolePick> = roles.get(role) ?? {};
  const named = args.cli ?? undefined;
  // A chat of Codex opened before T-414 has no `asked` to fill in, though it was told of `auto`. In Manual the user gets the card of such a
  // call as always, so there it counts as asked for: they may have asked.
  const self = args.asked === "self" || (args.asked == null && role === "research" && auto === true && !manual) ? { self: true as const } : {};
  if (pick.cli !== undefined && (named === undefined || named === pick.cli)) return { role, ...(pick as RolePick), picked: true, ...self };
  return { role, cli: named === undefined ? own : String(named), ...self };
}

/** Why the AI of a chat may not start this call on its own, or undefined. `asked` is its own word: this keeps quota and cards in check, it is no wall. */
export function selfRefusal(args: Record<string, unknown>, roles: Pick<Roles, "get">, at: { manual: boolean; nested: boolean }): string | undefined {
  if (args.asked !== "self") return undefined;
  const pick = roles.get("research");
  if (args.role !== "research") return `Only the user starts a review. ${ON_YOUR_OWN}`;
  if (!pick?.auto) return `The user has not allowed you to hand over reading on your own. ${ON_YOUR_OWN}`;
  if (args.cli != null && args.cli !== pick.cli) return `On your own you may only use the AI the user set for research: leave \`cli\` out. ${ON_YOUR_OWN}`;
  if (at.manual) return `In this permission mode the user is asked about each call, so do not hand over reading on your own. ${ON_YOUR_OWN}`;
  if (at.nested) return `Only the main AI of the chat hands over work. ${ON_YOUR_OWN}`;
  return undefined;
}

/**
 * `shown` (what the user sees of a call) with the AI and model a `delegate` goes to, which only the core knows. `args` = the neutral ones: `shown`
 * may be the CLI's own envelope around them (Codex: `arguments`), where the names are not at the top. A model the AI made up is left out: `delegate` takes none.
 */
export function withTarget(args: Record<string, unknown>, to: Target, shown = args): Record<string, unknown> {
  const { model: _asked, ...rest } = shown;
  const inner = rest.arguments;
  if (inner && typeof inner === "object" && "model" in inner) {
    const { model: _inner, ...others } = inner as Record<string, unknown>;
    rest.arguments = others;
  }
  return { ...rest, ...(args.cli == null ? { cli: to.cli } : {}), ...(to.model ? { model: to.model } : {}) };
}

/** One `delegate` call on its way from the gate to its run. `key`: its arguments, the only thing the run knows of the call. */
interface Call {
  callId: string;
  key: string;
  to: Target;
  allowed?: true;
  taken?: true;
}

/** Only what `delegate` takes: a CLI may drop the rest on the way (Claude's does). */
const keyOf = ({ goal, scope, done, permission, role, cli, asked }: Record<string, unknown>) => JSON.stringify([goal, scope, done, permission, role, cli, asked].map((v) => v ?? null));

/**
 * Who gets each `delegate` call of a turn, found out once, when the call comes to the gate: the user may change the table while the card waits, and
 * the AI that was allowed is the one that gets the code. By chat id.
 */
export class Targets {
  private readonly calls = new Map<string, Call[]>();

  constructor(private readonly roles: Pick<Roles, "get">) {}

  private find(chat: string, callId: string, key: string): Call | undefined {
    return this.calls.get(chat)?.find((c) => c.callId === callId && c.key === key);
  }

  /** The call is at the gate. */
  settle(chat: string, callId: string, args: Record<string, unknown>, own: string, manual = false): void {
    const key = keyOf(args);
    if (!this.find(chat, callId, key)) this.calls.set(chat, [...(this.calls.get(chat) ?? []), { callId, key, to: resolveTarget(args, own, this.roles, manual) }]);
  }

  allow(chat: string, callId: string, args: Record<string, unknown>): void {
    const call = this.find(chat, callId, keyOf(args));
    if (call) call.allowed = true;
  }

  /**
   * For the card and the step. An ACP agent may name the step otherwise than the call at the gate: then the last call with these arguments that has
   * not run. A step can also come before its call is at the gate: one that ran already is another call, and the table says who gets this one.
   */
  shown(chat: string, callId: string, args: Record<string, unknown>, own: string): Target {
    const key = keyOf(args);
    return (this.find(chat, callId, key) ?? (this.calls.get(chat) ?? []).filter((c) => c.key === key && !c.taken).at(-1))?.to ?? resolveTarget(args, own, this.roles);
  }

  /** For the run, once for each call. null: what was allowed and has not run yet is something else, so nobody allowed this. */
  take(chat: string, args: Record<string, unknown>, own: string): Target | null {
    const key = keyOf(args);
    const open = (this.calls.get(chat) ?? []).filter((c) => c.allowed && !c.taken);
    const call = open.filter((c) => c.key === key).at(-1); // the card answered last: an earlier one may never have run
    if (!call) return open.length ? null : resolveTarget(args, own, this.roles);
    call.taken = true;
    return call.to;
  }

  /** A new turn, or the chat is closed: calls that never ran are over. */
  forget(chat: string): void {
    this.calls.delete(chat);
  }
}
