// Saved CLI accounts (T-227, todo/tasks/archive/T-227-multi-account/README.md → Thiết kế chung): list, add,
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
  /** Which account (`Identity.key`) was in use and which is now, when known (T-387). */
  accountTimes: { changed(cli: string, from?: string, to?: string, at?: number): void };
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
  /** The CLI can also run on the login it shares with the terminal (id `SHARED`); `active` = it does now. */
  shared?: { active: boolean; email?: string; signedOut?: boolean };
  busy: number;
  /** The account in use has to be verified with the provider first (T-417). */
  needsVerify?: true;
  login?: { login_id: string; url?: string };
}

/** Id `switch` takes for the login the CLI shares with the terminal (only where `CliAccounts.shared` is given). */
export const SHARED = "shared";
/** The longest a switch waits to hear who the terminal is signed in as. */
const SHARED_KEY_MS = 5_000;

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
  /** Someone else is signed in in the terminal, on the login `cli` runs on: what was told of its cache is no longer so. */
  onTerminalChanged?: (cli: string) => void;
  loginSpawn?: LoginSpawn;
  killTree?: (pid: number) => Promise<void>;
  env?: NodeJS.ProcessEnv;
  loginTimeoutMs?: number;
}

export type LoginEvent = { cli: string; login_id: string } & ({ status: "url"; url: string } | { status: "done"; account: AccountView } | { status: "failed"; reason: string; detail?: string });

/** The account was signed in to again, in another folder than the one in use. */
const movedOn = (known: AccountEntry, inUse: Identity): boolean => known.folder !== undefined && known.folder !== inUse.folder;

export class Accounts {
  private readonly switching = new Set<string>();
  /** Per-CLI queue: a switch and the save-back after a turn never interleave. */
  private readonly locks = new Map<string, Promise<unknown>>();
  private readonly logins = new Map<string, { run: LoginRun; url?: string }>();
  /** Last account switched in, per CLI: who the login is when it carries no readable identity. */
  private readonly lastIn = new Map<string, string>();

  /** Entry just logged in to again while in use, per CLI: the store has the newer login, the CLI still the old one. */
  private readonly fresh = new Map<string, string>();

  constructor(private readonly o: AccountsOptions) {}

  /**
   * Remove temp login folders and temp login files a dead core left behind (they hold tokens). One sweep at a time: when this one ends,
   * no older one is still under way that would take a folder made from then on for a leftover.
   */
  sweep(): Promise<void> {
    return (this.swept = this.swept.catch(() => undefined).then(() => this.sweepNow()));
  }

  /** The startup sweep: a sign-in waits for it, or its new folder could pass for a leftover. */
  private swept: Promise<void> = Promise.resolve();

  private async sweepNow(): Promise<void> {
    await sweepTempLogins(this.o.store.dir);
    for (const [cli, slot] of Object.entries(this.o.slots)) {
      if (slot.sweepFolders) {
        await this.locked(cli, async () => {
          await slot.sweepFolders!(new Set((await this.o.store.list(cli)).flatMap((e) => (e.folder ? [e.folder] : []))));
        }).catch(() => undefined);
        continue;
      }
      // A switch cut short can leave a token nobody is named for: drop it (the store has its copy).
      if (!slot.unsupported && slot.useShared)
        await this.locked(cli, async () => {
          if (await slot.usesShared!()) await slot.useShared!();
        }).catch(() => undefined);
      const file = slot.file;
      if (slot.unsupported || !file) continue;
      const dir = path.dirname(file);
      const base = path.basename(file);
      for (const n of await readdir(dir).catch(() => [] as string[])) {
        if (n.startsWith(`${base}.`) && n.endsWith(".tmp")) await removeTemp(path.join(dir, n)).catch(() => undefined);
      }
    }
  }

  /** Who the terminal was last seen signed in as, and when that was asked: what an AI kept until then is that account's (T-387). */
  private readonly terminal = new Map<string, { key: string; at: number }>();
  private readonly looking = new Set<string>();

  /** Who the terminal is signed in as now; no answer in time = undefined. */
  private askTerminal(slot: CredentialSlot): Promise<string | undefined> {
    return Promise.race([slot.sharedKey!().catch(() => undefined), new Promise<undefined>((r) => setTimeout(r, SHARED_KEY_MS, undefined).unref())]);
  }

  /** The terminal is `key`, asked at `at`. In use = the CLI runs on that login: someone else than before means another account since then. */
  private sawTerminal(cli: string, key: string | undefined, at: number, inUse: boolean): void {
    const last = this.terminal.get(cli);
    if (!key || (last && at < last.at)) return;
    this.terminal.set(cli, { key, at });
    if (!inUse || !last || last.key === key) return;
    this.o.host.accountTimes.changed(cli, last.key, key, last.at);
    this.o.onTerminalChanged?.(cli);
  }

  /** The user may sign in to another account in the terminal while its login is the one in use: no switch tells. Asked after each turn. */
  async lookAtTerminal(cli: string): Promise<void> {
    const slot = this.o.slots[cli];
    if (!slot?.sharedKey || slot.unsupported || this.switching.has(cli)) return;
    const at = Date.now();
    if (!(await slot.usesShared?.())) return;
    this.sawTerminal(cli, await this.askTerminal(slot), at, true);
  }

  /** The same for every CLI, when a client asks what is still cached: one question at a time. Nobody waits for it, `onTerminalChanged` tells. */
  lookAtTerminals(): void {
    for (const cli of Object.keys(this.o.slots)) {
      if (this.looking.has(cli)) continue;
      this.looking.add(cli);
      void this.lookAtTerminal(cli).catch(() => undefined).finally(() => this.looking.delete(cli));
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
      const shared = slot.usesShared ? { shared: { active: await slot.usesShared(), ...(await slot.sharedWho?.()) } } : {};
      clis.push({ ...base, supported: true, accounts, ...shared, ...(data && who && !activeId ? { unsaved: who.email ? { email: who.email } : {} } : {}) });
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
      const known = await this.o.store.byKey(cli, who.key);
      // Logged in to again: what the CLI holds is the older login, never saved over the new one.
      if (known && (this.fresh.get(cli) === known.id || movedOn(known, who))) return known;
      if (!addUnknown && !known) return null;
      return this.o.store.put(cli, who, data);
    }
    // No readable identity (maybe a file caught half-written): never written over a saved login. A switch
    // keeps it as a new entry rather than drop it.
    if (!addUnknown) return null;
    return this.o.store.put(cli, { key: `${cli}:unknown:${Date.now()}`, label: "Current account" }, data);
  }

  /**
   * After a turn of `cli` ends: the CLI may have refreshed its token; save it into the matching entry so
   * the stored copy stays fresh. Never adds an entry, never runs during a switch; errors are ignored.
   */
  async saveBack(cli: string): Promise<void> {
    const slot = this.o.slots[cli];
    if (!slot || slot.unsupported || !this.o.store.vault.ready || this.switching.has(cli)) return;
    const again = this.fresh.get(cli);
    if (again) return void (await this.switch(cli, again).catch(() => undefined));
    if (slot.newFolder) {
      // The core stopped before that switch (`fresh` is gone): the store names the newer folder.
      const who = await slot.read().then((d) => d && this.who(slot, d), () => null);
      const known = who ? await this.o.store.byKey(cli, who.key).catch(() => undefined) : undefined;
      if (known && who && movedOn(known, who)) await this.switch(cli, known.id).catch(() => undefined);
      return;
    }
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
    if (id === SHARED && !slot.useShared) throw new AccountError("not_found", "no such account");
    if (id !== SHARED) await this.o.store.get(cli, id).catch((e: unknown) => {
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
    let was: string | undefined;
    let is: string | undefined;
    try {
      // Who the terminal is signed in as: that may have changed since the last switch. A slow answer is none, the switch does not wait for it.
      const asked = Date.now();
      const terminal = slot.sharedKey ? this.askTerminal(slot) : slot.useShared && SHARED;
      // No login of its own in the slot: the one shared with the terminal.
      const keyOf = async (d: Buffer | null) => (d ? this.who(slot, d)?.key : terminal);
      const closed = this.o.host.closeCli(cli);
      await closed;
      // A handle whose start was already under way when the gate closed: close it too once it is open.
      await gate.calls();
      await this.o.host.closeCli(cli);
      await gate.drain();
      await this.saveCurrent(cli, slot, true);
      const now = await slot.read();
      was = await keyOf(now);
      if (!now && slot.sharedKey) this.sawTerminal(cli, was, asked, true);
      const left = now ? this.who(slot, now)?.folder : undefined;
      if (id === SHARED) await slot.useShared!();
      // Read again: when the login in use is the target itself, it was just saved fresher than before.
      else await slot.write((await this.o.store.get(cli, id)).secret);
      is = await slot.read().then(keyOf, () => undefined);
      if (id === SHARED && now && slot.sharedKey) this.sawTerminal(cli, is, asked, false);
      // Another account too: the newer login is in the store, and `saveBack` must not undo what the user chose.
      this.fresh.delete(cli);
      // The folder just left may be the one from before a new sign-in: no account names it, and it still holds a login.
      if (slot.dropFolder && left && !(await this.o.store.list(cli)).some((e) => e.folder === left)) await slot.dropFolder(left).catch(() => undefined);
    } finally {
      gate.open();
      this.switching.delete(cli);
    }
    this.o.host.accountTimes.changed(cli, was, is);
    this.o.host.accountSwitched(cli);
    if (id === SHARED) {
      this.lastIn.delete(cli);
      this.o.audit?.("account_switch", { cli, label: SHARED });
      return { ok: true, account: { id, label: "Shared sign-in", active: true } };
    }
    this.lastIn.set(cli, id);
    const entry = await this.o.store.touch(cli, id);
    this.o.audit?.("account_switch", { cli, label: entry.label });
    return { ok: true, account: { id: entry.id, label: entry.label, ...(entry.email ? { email: entry.email } : {}), active: true } };
  }

  /**
   * Log in to a new account of `cli` in an empty temp folder (never touches the login in use).
   * `emit` gets the sign-in URL, then done / failed. Returns at once with the login id.
   */
  async add(cli: string, emit: (ev: LoginEvent) => void): Promise<{ login_id: string }> {
    this.need();
    const slot = this.slot(cli);
    if (!slot.homeVar || !(slot.fileName || slot.newFolder)) throw new AccountError("unsupported", `${cli} has no login command here`);
    await this.swept.catch(() => undefined);
    const folder = await slot.newFolder?.();
    if (this.logins.has(cli)) {
      await folder?.drop().catch(() => undefined);
      throw new AccountError("login_running", `a login for ${cli} is already open`);
    }
    const run = runLogin({
      cli,
      accountsDir: this.o.store.dir,
      homeVar: slot.homeVar,
      ...(slot.fileName ? { fileName: slot.fileName } : {}),
      ...(folder ? { folder } : {}),
      ...(slot.loginEnv ? { loginEnv: (dir: string) => slot.loginEnv!(dir) } : {}),
      ...(slot.adopt ? { adopt: (dir: string, data: Buffer) => slot.adopt!(dir, data) } : {}),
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
        if (!out.ok) {
          if (out.reason !== "cancelled") console.warn(`[core] ${cli} login ${out.reason}: ${out.detail ?? ""}`);
          return emit({ cli, login_id: run.id, status: "failed", reason: out.reason, ...(out.detail ? { detail: out.detail } : {}) });
        }
        const who: Identity = this.who(slot, out.data) ?? { key: `${cli}:unknown:${Date.now()}` };
        const { e, inUse } = await this.locked(cli, async () => {
          const now = await slot.read().catch(() => null);
          const inUse = now !== null && this.who(slot, now)?.key === who.key;
          const old = (await this.o.store.byKey(cli, who.key))?.folder;
          if (old && who.folder && old !== who.folder) await slot.succeed?.(old, who.folder).catch(() => undefined);
          const e = await this.o.store.put(cli, who, out.data);
          // Signed in to again in a new folder: the old one goes, unless Claude still runs in it (the next start's sweep takes it then).
          if (old && old !== who.folder && !inUse) await slot.dropFolder?.(old).catch(() => undefined);
          if (inUse) this.fresh.set(cli, e.id);
          return { e, inUse };
        });
        // The account in use was logged in to again: put the new login in place now, or after the running turn.
        if (inUse) await this.switch(cli, e.id).catch(() => undefined);
        this.o.audit?.("account_add", { cli, label: e.label });
        emit({ cli, login_id: run.id, status: "done", account: { id: e.id, label: e.label, ...(e.email ? { email: e.email } : {}), active: inUse } });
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
    const slot = this.o.slots[cli];
    // Where the login in use is Studio's own copy too, forgetting it means leaving it first.
    if (slot?.useShared && !slot.unsupported && (await this.list()).clis.find((c) => c.cli === cli)?.accounts.some((a) => a.id === id && a.active)) await this.switch(cli, SHARED);
    const folder = (await this.o.store.list(cli)).find((e) => e.id === id)?.folder;
    await this.o.store.remove(cli, id).catch(() => {
      throw new AccountError("not_found", "no such account");
    });
    // One that cannot go now (a file still open) goes at the next start.
    if (folder) await slot?.dropFolder?.(folder).catch(() => undefined);
    if (this.lastIn.get(cli) === id) this.lastIn.delete(cli);
    if (this.fresh.get(cli) === id) this.fresh.delete(cli);
    this.o.audit?.("account_remove", { cli });
    return { ok: true };
  }
}
