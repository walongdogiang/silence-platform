// Which account each chat runs on (T-418.2), and closing the AI of a chat when its account changes (T-227). A chat without a choice
// of its own goes by the account in use. docs/security/accounts.md → Tài khoản của từng chat.
import { ErrorCodes, RpcFailure } from "../api/jsonrpc.js";
import type { AuditLog } from "../store/audit.js";
import type { ChatLog } from "../store/chatLog.js";
import { AccountTimes, latestCache } from "./cacheMeter.js";
import { obj, str } from "./common.js";
import type { Session } from "./manager.js";
import { chatBusy } from "./phoneMessage.js";

/** What the saved accounts (`accounts/accounts.ts`) say of a choice. */
export interface SavedAccounts {
  /** Throws when `id` cannot be chosen for a chat of `cli`. */
  choosable(cli: string, id: string): Promise<void>;
  /** The id of the account in use, when it has one. */
  inUse(cli: string): Promise<string | undefined>;
}

/** What `ChatAccounts` needs of the session manager; each member is the manager's own of that name. */
export interface ChatAccountsHost {
  chats: ChatLog;
  audit: AuditLog;
  get(id: unknown): Session;
  open(): Iterable<Session>;
  busy(s: Session): boolean;
  /** Side runs on `cli`, or on one account of it only. */
  busyWith(cli: string, account?: string): number;
  pump(): void;
  track(p: Promise<unknown>): void;
}

const keyOf = (cli: string, id: string) => `${cli}:${id}`;

export class ChatAccounts {
  readonly times = new AccountTimes();
  /** Bumped when every process of a CLI, or of one account (`keyOf`), is to be opened anew. */
  private readonly epochs = new Map<string, number>();
  /** Accounts being removed: nothing starts on them, no chat takes them. */
  private readonly leaving = new Set<string>();
  /** Accounts that a chat is changing to now. */
  private readonly taking = new Map<string, number>();

  constructor(private readonly m: ChatAccountsHost) {}

  private bump(key: string): void {
    this.epochs.set(key, (this.epochs.get(key) ?? 0) + 1);
  }

  /**
   * What the chat's AI has to run on now. Kept with a handle from when its start began: when it is another one later, the handle is
   * opened anew before it is used, also one whose start was under way meanwhile.
   */
  stamp(s: Session): string {
    const id = s.accounts.get(s.backend);
    return [this.epochs.get(s.backend) ?? 0, id ?? "", (id && this.epochs.get(keyOf(s.backend, id))) ?? 0].join("|");
  }

  /** Is this account being removed? */
  isLeaving(cli: string, id: string): boolean {
    return this.leaving.has(keyOf(cli, id));
  }

  /** Chats whose turn is being prepared or running with `cli`, plus side runs on it. */
  cliBusy(cli: string): number {
    let n = this.m.busyWith(cli);
    for (const s of this.m.open()) {
      if ((s.starting || (s.running && !s.queued)) && (s.turnCli ?? s.backend) === cli) n++;
      else if (s.rewinding && s.backend === cli) n++;
    }
    return n;
  }

  /** From its next turn on a chat of `cli` opens it anew; a turn that runs goes on (T-367.6). */
  outdate(cli: string): void {
    this.bump(cli);
  }

  /**
   * Close every handle of `cli` (T-227). The epoch is bumped before the first await, so a turn that
   * starts from here on reopens its handle (through the CLI's gate) instead of using the closed one.
   */
  async closeCli(cli: string): Promise<void> {
    this.bump(cli);
    await this.close([...this.m.open()].filter((s) => s.backend === cli));
  }

  private async close(chats: Session[]): Promise<void> {
    await Promise.all(
      chats.map((s) => {
        s.inSync = false;
        // Not there yet: being opened. The new epoch makes it stale, so its first turn opens it again.
        return s.handle?.close().catch(() => undefined);
      }),
    );
  }

  /**
   * `session.set_account`: this chat alone goes on with another account of `cli`; its AI resumes the same session with the next
   * message. Written down first: a chat that forgot its choice would run on the wrong account after a restart.
   */
  async set(params: unknown, saved: SavedAccounts): Promise<{ ok: true }> {
    const p = obj(params);
    const s = this.m.get(p.session_id);
    const cli = str(p.cli) ?? s.backend;
    const id = str(p.id);
    if (!id) throw new RpcFailure(ErrorCodes.InvalidParams, "id is required");
    const key = keyOf(cli, id);
    // No handle: it is still being opened, on the account it had.
    if (this.m.busy(s) || s.cutting || s.draining || !s.handle) throw chatBusy();
    if (this.leaving.has(key)) throw new RpcFailure(ErrorCodes.InvalidRequest, "this account is being removed", { code: "busy" });
    s.starting = true;
    this.taking.set(key, (this.taking.get(key) ?? 0) + 1);
    try {
      await s.closing?.catch(() => undefined);
      await s.measuring?.catch(() => undefined);
      await saved.choosable(cli, id);
      const before = s.accounts.get(cli) ?? (await saved.inUse(cli));
      const moved = before !== id;
      const left = moved && cli === s.backend ? (s.background?.running.length ?? 0) : 0;
      if (left && p.force !== true) throw new RpcFailure(ErrorCodes.InvalidRequest, `${left} command(s) still run in the background of this chat`, { code: "background", count: left });
      // Lost to a switch in Settings before this choice: from here on those are not looked at for this chat.
      const cache = s.cache?.cli === cli ? s.cache : latestCache(await this.m.chats.read(s.id), cli);
      const cold = moved || (!s.accounts.has(cli) && cache?.turn !== undefined && this.times.lost(cli, cache.at));
      await this.m.chats.append(s.id, { type: "account", cli, id, ...(cold ? { moved: true as const } : {}) });
      const fresh = s.epoch === this.stamp(s);
      s.accounts.set(cli, id);
      if (cold && s.cache?.cli === cli && s.cache.turn !== undefined) s.cache = { ...s.cache, moved: true };
      if (cli === s.backend) {
        // The same account, by name now: its process is the right one.
        if (!moved && fresh) s.epoch = this.stamp(s);
        else {
          // The stamp does not tell: back on the first account it is the one of the handle closed here.
          s.reopen = true;
          await this.close([s]);
        }
      }
      this.m.track(this.m.audit.append({ session: s.id, kind: "chat_account", detail: { cli, id, moved } }));
      return { ok: true };
    } finally {
      const n = (this.taking.get(key) ?? 1) - 1;
      if (n) this.taking.set(key, n);
      else this.taking.delete(key);
      s.starting = false;
      queueMicrotask(() => this.m.pump());
    }
  }

  private on(cli: string, id: string): Session[] {
    return [...this.m.open()].filter((s) => s.accounts.get(cli) === id);
  }

  /**
   * The account is about to be removed: undefined when something runs on it, else nothing starts on it until `over`, and the
   * processes of the chats that chose it end (`closed`: told to).
   */
  leave(cli: string, id: string): { closed: Promise<void>; over: () => void } | undefined {
    const key = keyOf(cli, id);
    const chats = this.on(cli, id);
    // One that is busy with another AI, and does not have this one open, is in nobody's way.
    const uses = (s: Session) => (s.backend === cli ? this.m.busy(s) || Boolean(s.cutting || s.draining || !s.handle || s.background?.running.length) : this.m.busy(s) && s.turnCli === cli);
    if (this.leaving.has(key) || this.taking.has(key) || this.m.busyWith(cli, id) > 0 || chats.some(uses)) return undefined;
    this.leaving.add(key);
    this.bump(key);
    return { closed: this.close(chats.filter((s) => s.backend === cli)), over: () => void this.leaving.delete(key) };
  }

  /** Signed in to again, in another folder: chats that chose it open their AI anew. True while an open chat or a side run may still be in the old one. */
  renewed(cli: string, id: string): boolean {
    this.bump(keyOf(cli, id));
    return this.m.busyWith(cli, id) > 0 || this.on(cli, id).some((s) => s.backend === cli);
  }
}
