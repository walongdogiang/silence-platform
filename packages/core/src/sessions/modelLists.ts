// The models of each AI for the picker (T-034, T-132), by account, as plans differ (T-418.3). Kept for this run.
import type { Backend, BackendModel } from "../backends/types.js";
import { whyFailed } from "./common.js";
import type { AccountsInUse, On, OnOrCli } from "./inUse.js";
import type { Session } from "./manager.js";

/** What `ModelLists` needs of the session manager. */
export interface ModelHost {
  inUse: AccountsInUse;
  open(): Iterable<Session>;
  stale(s: Session): boolean;
  /** What the chat's own AI runs on. */
  on(s: Session): On;
}

export class ModelLists {
  /** A failure of `listModels` is retried after a minute. */
  private readonly lists = new Map<string, { at: number; list: BackendModel[] | null }>();

  /** Times an AI was forgotten: a list asked for before the last one may be of another account. */
  private readonly forgotten = new Map<string, number>();

  constructor(private readonly m: ModelHost) {}

  forget(cli: string): void {
    this.forgotten.set(cli, (this.forgotten.get(cli) ?? 0) + 1);
    for (const key of this.lists.keys()) if (key.startsWith(`${cli}:`)) this.lists.delete(key);
  }

  /** Asks the backend's `listModels`, else a live session on that account; null: nobody could say. */
  async get(x: OnOrCli, backend: Backend): Promise<BackendModel[] | null> {
    const { cli, account } = this.m.inUse.on(x);
    const key = this.m.inUse.key(x);
    const known = this.lists.get(key);
    if (known && (known.list || Date.now() - known.at < 60_000)) return known.list;
    const before = this.forgotten.get(cli);
    let list: BackendModel[] | null = null;
    // Why each source gave nothing (T-141); logged once when none worked, so an empty picker has a cause.
    let fromBackend = "not supported";
    const fromSessions: string[] = [];
    try {
      const got = await backend.listModels?.(typeof x === "string" ? undefined : account);
      if (got?.length) list = got;
      else if (got) fromBackend = "returned an empty list";
    } catch (e) {
      // CLI missing or not logged in: try a live session, then give up for a minute.
      fromBackend = `threw: ${whyFailed(e)}`;
    }
    for (const s of list ? [] : this.m.open()) {
      // Claude answers only once it was talked to.
      if (s.backend !== cli || !s.handle.models || !s.backendSessionId || this.m.stale(s) || this.m.inUse.key(this.m.on(s)) !== key) continue;
      let why = "returned an empty list";
      const got = await s.handle.models().catch((e: unknown) => {
        why = `threw: ${whyFailed(e)}`;
        return [] as BackendModel[];
      });
      if (got.length) {
        list = got;
        break;
      }
      fromSessions.push(why);
    }
    if (this.forgotten.get(cli) !== before) return this.get(x, backend);
    // The picker has something to show meanwhile: nothing is wrong, and the next session that opens is asked at once.
    if (!list && backend.fallbackModels) return null;
    if (!list) console.warn(`[core] models.list ${cli}: no models (listModels: ${fromBackend}; live session: ${fromSessions.join(", ") || "none"})`);
    this.lists.set(key, { at: Date.now(), list });
    return list;
  }
}
