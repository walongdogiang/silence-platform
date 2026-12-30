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
  const { cli, model, effort } = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  if (!isName(cli)) return null;
  if (model !== undefined && model !== "" && !isName(model)) return null;
  if (effort !== undefined && effort !== "auto" && !EFFORTS.includes(effort)) return null;
  return { cli, ...(model && model !== "auto" ? { model: model as string } : {}), ...(effort && effort !== "auto" ? { effort: effort as Effort } : {}) };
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

  view(): RolesView {
    const t = this.read();
    return t ? { roles: { ...t } } : { roles: {}, broken: true };
  }

  /**
   * `null`: the chat's own AI again. A table that cannot be read starts anew. What takes time to find out about the pick is done in `find`, in line
   * with the other calls: of two choices the later one stays, or the code would go to an AI the user no longer sees picked.
   */
  set(role: RoleId, find: RolePick | null | (() => Promise<RolePick>)): Promise<void> {
    const run = this.chain.then(async () => {
      const pick = typeof find === "function" ? await find() : find;
      const { [role]: _old, ...rest } = this.read() ?? {};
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

/** Who gets a task. `picked`: from the user's table, so a missing model is that AI's default, not the model of the chat. */
export interface Target extends RolePick {
  role: RoleId;
  picked?: true;
}

/**
 * The AI that gets a `delegate` call: the one it names, else the one of its role, else the one that asks (`own`). One that is named and is also
 * the one of the role runs as the user set it. The card, the step and the run all ask here, so none of them names another AI than the one that runs.
 */
export function resolveTarget(args: Record<string, unknown>, own: string, roles: Pick<Roles, "get">): Target {
  const role = isRole(args.role) ? args.role : "review";
  const pick = roles.get(role);
  const named = args.cli ?? undefined;
  if (pick && (named === undefined || named === pick.cli)) return { role, ...pick, picked: true };
  return { role, cli: named === undefined ? own : String(named) };
}

/**
 * `shown` (what the user sees of a call) with the AI and model a `delegate` goes to, which only the core knows. `args` = the neutral ones: `shown`
 * may be the CLI's own envelope around them (Codex), where the names are not at the top.
 */
export function withTarget(name: string, args: Record<string, unknown>, own: string, roles: Pick<Roles, "get">, shown = args): Record<string, unknown> {
  if (name !== "delegate") return shown;
  const to = resolveTarget(args, own, roles);
  const { model: _asked, ...rest } = shown; // `delegate` takes no model: one the AI made up is not the one that runs
  return { ...rest, ...(args.cli == null ? { cli: to.cli } : {}), ...(to.model ? { model: to.model } : {}) };
}
