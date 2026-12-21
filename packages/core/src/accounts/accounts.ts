// Saved CLI accounts (T-227, todo/tasks/T-227-multi-account/README.md → Thiết kế chung): list, add,
// switch, rename, remove. A switch swaps the CLI's login file only once every process of that CLI has
// stopped (`CliGate`), and saves the login in use back first, into the entry of the same identity, so
// a login is never lost. Nothing here returns or logs a token.
import { readdir } from "node:fs/promises";
import path from "node:path";
import { AccountStore, AccountsUnavailable, type AccountEntry } from "./vault.js";
import type { CliGate } from "./gate.js";
import { removeTemp, type CredentialSlot, type Identity } from "./slots.js";
import { runLogin, sweepTempLogins, type LoginRun, type LoginSpawn } from "./login.js";

/** What the session manager does for a switch. */
export interface AccountHost {
  cliBusy(cli: string): number;
  closeCli(cli: string): Promise<void>;
  accountSwitched(cli: string): void;
}

export interface AccountView {
  id: string;
  label: string;
  email?: string;
  active: boolean;
  /** The saved copy cannot be opened (Studio's key changed): log in again. */
  broken?: boolean;
}

export interface CliAccounts {
  cli: string;
  supported: boolean;
  reason?: string;
  accounts: AccountView[];
  /** Logged in with an account not saved yet (it is saved by the next switch). */
  unsaved?: { email?: string };
  busy: number;
  login?: { login_id: string; url?: string };
}

export class AccountError extends Error {
  constructor(
    readonly code: "unavailable" | "unsupported" | "busy" | "switching" | "login_running" | "not_found" | "not_logged_in",
    message: string,
  ) {
    super(message);
  }
}

export interface AccountsOptions {
  store: AccountStore;
  slots: Record<string, CredentialSlot>;
  gates: Record<string, CliGate>;
  host: AccountHost;
  audit?: (kind: string, detail: Record<string, unknown>) => void;
  loginSpawn?: LoginSpawn;
  killTree?: (pid: number) => Promise<void>;
  env?: NodeJS.ProcessEnv;
  loginTimeoutMs?: number;
}

export type LoginEvent = { cli: string; login_id: string } & ({ status: "url"; url: string } | { status: "done"; account: AccountView } | { status: "failed"; reason: string });

export class Accounts {
  private readonly switching = new Set<string>();
  /** Per-CLI queue: a switch and the save-back after a turn never interleave. */
  private readonly locks = new Map<string, Promise<unknown>>();
  private readonly logins = new Map<string, { run: LoginRun; url?: string }>();
  /** Last account switched in, per CLI: who the login is when it carries no readable identity. */
  private readonly lastIn = new Map<string, string>();

  constructor(private readonly o: AccountsOptions) {}

  /** Remove temp login folders and temp login files a dead core left behind (they hold tokens). */
  async sweep(): Promise<void> {
    await sweepTempLogins(this.o.store.dir);
    for (const slot of Object.values(this.o.slots)) {
      const file = slot.file;
      if (slot.unsupported || !file) continue;
      const dir = path.dirname(file);
      const base = path.basename(file);
      for (const n of await readdir(dir).catch(() => [] as string[])) {
        if (n.startsWith(`${base}.`) && n.endsWith(".tmp")) await removeTemp(path.join(dir, n)).catch(() => undefined);
      }
    }
  }

  private locked<T>(cli: string, fn: () => Promise<T>): Promise<T> {
    const run = (this.locks.get(cli) ?? Promise.resolve()).then(fn, fn);
    this.locks.set(cli, run.catch(() => undefined));
    return run;
  }

  private slot(cli: string): CredentialSlot {
    const s = this.o.slots[cli];
    if (!s) throw new AccountError("unsupported", `unknown CLI: ${cli}`);
    if (s.unsupported) throw new AccountError("unsupported", s.unsupported);
    return s;
  }

  private need(): void {
    if (!this.o.store.vault.ready) throw new AccountError("unavailable", new AccountsUnavailable().message);
  }

  private who(slot: CredentialSlot, data: Buffer): Identity | null {
    return slot.identity(data, (x) => this.o.store.vault.fingerprint(x));
  }

  /** Why a CLI's login cannot be swapped right now (config), or null. */
  private async blocked(slot: CredentialSlot): Promise<string | null> {
    return (await slot.configBlock?.()) ?? null;
  }

  async list(): Promise<{ available: boolean; clis: CliAccounts[] }> {
    const available = this.o.store.vault.ready;
    const clis: CliAccounts[] = [];
    for (const [cli, slot] of Object.entries(this.o.slots)) {
      const login = this.logins.get(cli);
      const base = { cli, busy: this.o.host.cliBusy(cli), accounts: [] as AccountView[], ...(login ? { login: { login_id: login.run.id, ...(login.url ? { url: login.url } : {}) } } : {}) };
      const reason = slot.unsupported ?? (await this.blocked(slot));
      if (reason) {
        clis.push({ ...base, supported: false, reason });
        continue;
      }
      if (!available) {
        clis.push({ ...base, supported: true });
        continue;
      }
      const entries = await this.o.store.list(cli);
      const data = await slot.read().catch(() => null);
      const who = data ? this.who(slot, data) : null;
      const activeId = who ? entries.find((e) => e.key === who.key)?.id : data ? this.lastIn.get(cli) : undefined;
      const accounts: AccountView[] = [];
      for (const e of entries) {
        const broken = await this.o.store.get(cli, e.id).then(
          () => false,
          () => true,
        );
        accounts.push({ id: e.id, label: e.label, ...(e.email ? { email: e.email } : {}), active: e.id === activeId, ...(broken ? { broken } : {}) });
      }
      clis.push({ ...base, supported: true, accounts, ...(data && who && !activeId ? { unsaved: who.email ? { email: who.email } : {} } : {}) });
    }
    return { available, clis };
  }

  /**
   * Save the login now in the CLI's file into the entry of the same identity. `addUnknown`: a login no
   * entry matches is added (a switch must never drop it); otherwise it is left alone.
   */
  private async saveCurrent(cli: string, slot: CredentialSlot, addUnknown: boolean): Promise<AccountEntry | null> {
    const data = await slot.read();
    if (!data) return null;
    const who = this.who(slot, data);
    if (who) {
      if (!addUnknown && !(await this.o.store.byKey(cli, who.key))) return null;
      return this.o.store.put(cli, who, data);
    }
    // No readable identity (maybe a file caught half-written): never written over a saved login. A switch
    // keeps it as a new entry rather than drop it.
    if (!addUnknown) return null;
    return this.o.store.put(cli, { key: `${cli}:unknown:${Date.now()}`, label: "Tài khoản hiện tại" }, data);
  }

  /**
   * After a turn of `cli` ends: the CLI may have refreshed its token; save it into the matching entry so
   * the stored copy stays fresh. Never adds an entry, never runs during a switch; errors are ignored.
   */
  async saveBack(cli: string): Promise<void> {
    const slot = this.o.slots[cli];
    if (!slot || slot.unsupported || !this.o.store.vault.ready || this.switching.has(cli)) return;
    await this.locked(cli, async () => {
      if (this.switching.has(cli) || (await this.o.store.list(cli)).length === 0) return;
      await this.saveCurrent(cli, slot, false);
    }).catch(() => undefined);
  }

  async switch(cli: string, id: string): Promise<{ ok: true; account: AccountView }> {
    this.need();
    const slot = this.slot(cli);
    const block = await this.blocked(slot);
    if (block) throw new AccountError("unsupported", block);
    const gate = this.o.gates[cli];
    if (!gate) throw new AccountError("unsupported", `no gate for ${cli}`);
    // Read the target first: a broken saved copy fails here, before anything is closed.
    await this.o.store.get(cli, id).catch((e: unknown) => {
      throw e instanceof AccountsUnavailable ? new AccountError("unavailable", e.message) : new AccountError("not_found", "no such account");
    });
    if (this.switching.has(cli)) throw new AccountError("switching", `an account switch of ${cli} is already running`);
    return this.locked(cli, () => this.switchLocked(cli, id, slot, gate));
  }

  private async switchLocked(cli: string, id: string, slot: CredentialSlot, gate: CliGate): Promise<{ ok: true; account: AccountView }> {
    // From the busy check to the epoch bump in `closeCli` nothing awaits: no turn can slip in between.
    if (this.switching.has(cli)) throw new AccountError("switching", `an account switch of ${cli} is already running`);
    const busy = this.o.host.cliBusy(cli);
    if (busy > 0) throw new AccountError("busy", `${busy} chat(s) are using ${cli}: wait for them to finish`);
    this.switching.add(cli);
    gate.close();
    try {
      const closed = this.o.host.closeCli(cli);
      await closed;
      // A handle whose start was already under way when the gate closed: close it too once it is open.
      await gate.calls();
      await this.o.host.closeCli(cli);
      await gate.drain();
      await this.saveCurrent(cli, slot, true);
      // Read again: when the login in use is the target itself, it was just saved fresher than before.
      await slot.write((await this.o.store.get(cli, id)).secret);
    } finally {
      gate.open();
      this.switching.delete(cli);
    }
    this.lastIn.set(cli, id);
    this.o.host.accountSwitched(cli);
    const entry = await this.o.store.touch(cli, id);
    this.o.audit?.("account_switch", { cli, label: entry.label });
    return { ok: true, account: { id: entry.id, label: entry.label, ...(entry.email ? { email: entry.email } : {}), active: true } };
  }

  /**
   * Log in to a new account of `cli` in an empty temp folder (never touches the login in use).
   * `emit` gets the sign-in URL, then done / failed. Returns at once with the login id.
   */
  add(cli: string, emit: (ev: LoginEvent) => void): { login_id: string } {
    this.need();
    const slot = this.slot(cli);
    if (!slot.homeVar || !slot.fileName) throw new AccountError("unsupported", `${cli} has no login command here`);
    if (this.logins.has(cli)) throw new AccountError("login_running", `a login for ${cli} is already open`);
    const run = runLogin({
      cli,
      accountsDir: this.o.store.dir,
      homeVar: slot.homeVar,
      fileName: slot.fileName,
      ...(this.o.env ? { env: this.o.env } : {}),
      ...(this.o.loginSpawn ? { spawnFn: this.o.loginSpawn } : {}),
      ...(this.o.killTree ? { kill: this.o.killTree } : {}),
      ...(this.o.loginTimeoutMs ? { timeoutMs: this.o.loginTimeoutMs } : {}),
      onUrl: (url) => {
        const l = this.logins.get(cli);
        if (l) l.url = url;
        emit({ cli, login_id: run.id, status: "url", url });
      },
    });
    this.logins.set(cli, { run });
    void run.done
      .then(async (out) => {
        if (!out.ok) return emit({ cli, login_id: run.id, status: "failed", reason: out.reason });
        const who = this.who(slot, out.data) ?? { key: `${cli}:unknown:${Date.now()}` };
        const e = await this.o.store.put(cli, who, out.data);
        this.o.audit?.("account_add", { cli, label: e.label });
        emit({ cli, login_id: run.id, status: "done", account: { id: e.id, label: e.label, ...(e.email ? { email: e.email } : {}), active: false } });
      })
      .catch((e: unknown) => emit({ cli, login_id: run.id, status: "failed", reason: e instanceof Error ? e.message : String(e) }))
      .finally(() => this.logins.delete(cli));
    return { login_id: run.id };
  }

  addCancel(cli: string): { ok: true } {
    this.logins.get(cli)?.run.cancel();
    return { ok: true };
  }

  async rename(cli: string, id: string, label: string): Promise<{ ok: true }> {
    this.need();
    const clean = label.trim().slice(0, 80);
    if (!clean) throw new AccountError("not_found", "the name is empty");
    await this.o.store.rename(cli, id, clean).catch(() => {
      throw new AccountError("not_found", "no such account");
    });
    return { ok: true };
  }

  /** Forget Studio's copy; the CLI's own login is not touched (logging out could revoke the token). */
  async remove(cli: string, id: string): Promise<{ ok: true }> {
    this.need();
    await this.o.store.remove(cli, id).catch(() => {
      throw new AccountError("not_found", "no such account");
    });
    if (this.lastIn.get(cli) === id) this.lastIn.delete(cli);
    this.o.audit?.("account_remove", { cli });
    return { ok: true };
  }
}
