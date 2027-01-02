// Saved CLI accounts (T-227, todo/tasks/archive/T-227-multi-account/README.md → Thiết kế chung): list, add,
// switch, rename, remove. A switch swaps the CLI's login file only once every process of that CLI has
// stopped (`CliGate`), and saves the login in use back first, into the entry of the same identity, so
// a login is never lost. Nothing here returns or logs a token.
import type { AccountNow } from "./accountTool.js";
import type { AccountProfile } from "./profile.js";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { keyOf, TERMINAL } from "../sessions/inUse.js";
import { AccountStore, AccountsUnavailable, replace, type AccountEntry } from "./vault.js";
import type { CliGate } from "./gate.js";
import { removeTemp, type CredentialSlot, type Identity, type LoginFolder } from "./slots.js";
import type { VerifyCheck } from "./verify.js";
import { LOGIN_TIMEOUT_MS, runLogin, sweepTempLogins, type LoginRun, type LoginSpawn } from "./login.js";

/** What the session manager does for a switch. */
export interface AccountHost {
  cliBusy(cli: string): number;
  closeCli(cli: string): Promise<void>;
  /** `id`: the account in use now, `"shared"` = the terminal's login. */
  accountSwitched(cli: string, id: string): void;
  /** That account is gone for good. */
  removed(cli: string, id: string): void;
  /** Does anything run on, or wait for, the terminal's login, when that is not the one in use? */
  onTerminal(cli: string): boolean;
  /** Somebody else is signed in in the terminal now. Over once what was known of the other one is off the disk. */
  terminalChanged(cli: string): Promise<void>;
  /** `ChatAccounts.leave` and `renewed`: chats and side runs that chose this account (T-418.2). */
  leave(cli: string, id: string): { closed: Promise<void>; over: () => void } | undefined;
  renewed(cli: string, id: string): boolean;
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

/** `same`: the added account (its `id`) that is the same one, so it has the same usage limits (T-437.1). */
export interface SharedView {
  active: boolean;
  email?: string;
  signedOut?: boolean;
  same?: string;
}

export interface CliAccounts {
  cli: string;
  supported: boolean;
  reason?: string;
  accounts: AccountView[];
  /** Logged in with an account not saved yet (it is saved by the next switch). */
  unsaved?: { email?: string };
  /** The CLI can also run on the login it shares with the terminal (id `SHARED`); `active` = it does now. */
  shared?: SharedView;
  busy: number;
  /** The account in use has to be verified with the provider first (T-417). */
  needsVerify?: true;
  login?: LoginView;
}

/** A sign-in under way. */
export interface LoginView {
  login_id: string;
  url?: string;
  /** The account it has to be, by email (T-421). */
  expect?: string;
  verify?: VerifyView;
  /** Signed in and saved; the AI is asked whether it answers. */
  checking?: true;
}

/** The provider wants the account verified first. `link`: there is a page to open; it was `opened` once. The link itself is never told. */
export interface VerifyView {
  link: boolean;
  opened: boolean;
  /** The login is saved already: going on asks the AI again, the browser is not needed. */
  saved?: true;
  /** The user went on after an earlier page, and the provider still refuses (T-425). */
  still?: true;
}

interface Login {
  id: string;
  emit: (ev: LoginEvent) => void;
  expect?: string;
  run?: LoginRun;
  url?: string;
  verify?: { link?: string; opened: boolean; expires: ReturnType<typeof setTimeout> };
  checking?: true;
  /** Signed in and saved (T-422): what is left is that the AI answers. */
  saved?: { account: AccountView; secret: Buffer; /** What came of the last question. */ check: VerifyCheck };
  /** The user went on after the step to verify; `visited`: and had opened its page. */
  again?: true;
  visited?: true;
  /** Cancel, also when the login command is over and only its folder still goes. */
  cancelled?: true;
}

/** Id `switch` takes for the login the CLI shares with the terminal (only where `CliAccounts.shared` is given). */
export const SHARED = TERMINAL;
/** The longest a switch waits to hear who the terminal is signed in as. */
const SHARED_KEY_MS = 5_000;

export class AccountError extends Error {
  constructor(
    readonly code: "unavailable" | "unsupported" | "busy" | "switching" | "login_running" | "no_link" | "not_found" | "not_logged_in",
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
  /** How long a CLI's process may still be there after its chat was closed, where nobody can wait for its end. */
  lingerMs?: Partial<Record<string, number>>;
  loginSpawn?: LoginSpawn;
  killTree?: (pid: number) => Promise<void>;
  env?: NodeJS.ProcessEnv;
  /** How long a sign-in may take, and how long the link to verify an account is kept. */
  loginTimeoutMs?: number;
  /** Asks the AI on a login just made, beside the one in use. */
  answers?: (cli: string, login: Buffer) => Promise<{ check: VerifyCheck; /** When the account has to be verified: the page for it. As secret as `Login.verify.link`. */ link?: string }>;
}

type LoginStep = { status: "url"; url: string } | ({ status: "verify" } & VerifyView) | { status: "checking"; account: AccountView } | { status: "done"; account: AccountView; check?: VerifyCheck } | { status: "failed"; reason: string; detail?: string };
export type LoginEvent = { cli: string; login_id: string } & LoginStep;

/** The account was signed in to again, in another folder than the one in use. */
const movedOn = (known: AccountEntry, inUse: Identity): boolean => known.folder !== undefined && known.folder !== inUse.folder;

const UNVERIFIED: VerifyCheck = { state: "refused", why: "verify" };

const verifyView = (l: Login, v: NonNullable<Login["verify"]>): VerifyView => ({
  link: v.link !== undefined,
  opened: v.opened,
  ...(l.saved ? { saved: true as const } : {}),
  ...(l.visited ? { still: true as const } : {}),
});

const loginView = (l: Login): LoginView => ({
  login_id: l.id,
  ...(l.url ? { url: l.url } : {}),
  ...(l.expect ? { expect: l.expect } : {}),
  ...(l.verify ? { verify: verifyView(l, l.verify) } : {}),
  ...(l.checking ? { checking: true as const } : {}),
});

export class Accounts {
  private readonly switching = new Set<string>();
  /** Per-CLI queue: a switch and the save-back after a turn never interleave. */
  private readonly locks = new Map<string, Promise<unknown>>();
  private readonly logins = new Map<string, Login>();
  /** CLIs an account of which is being removed. */
  private readonly removing = new Map<string, string>();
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
      const bases = [file, ...(slot.otherFiles ?? [])].map((f) => path.basename(f));
      for (const n of await readdir(dir).catch(() => [] as string[])) {
        if (bases.some((b) => n.startsWith(`${b}.`)) && n.endsWith(".tmp")) await removeTemp(path.join(dir, n)).catch(() => undefined);
      }
    }
  }

  /** Who the terminal was last seen signed in as, and when that was asked: what an AI kept until then is that account's (T-387). */
  private readonly terminal = new Map<string, { key?: string; hash: string; at: number }>();
  /** What `terminal` had when 5ilence ended: a hash, no name. */
  private terminalRead: Promise<void> | undefined;
  private get terminalFile(): string {
    return path.join(this.o.store.dir, "terminal.json");
  }

  private readTerminal(): Promise<void> {
    return (this.terminalRead ??= readFile(this.terminalFile, "utf8").then(
      (text) => {
        for (const [cli, t] of Object.entries(JSON.parse(text) as Record<string, { hash?: unknown; at?: unknown }>)) if (typeof t?.hash === "string" && typeof t.at === "number" && !this.terminal.has(cli)) this.terminal.set(cli, { hash: t.hash, at: t.at });
      },
    ).catch(() => undefined)); // none yet, or broken: who it is now is the first one known
  }

  private terminalWrites: Promise<void> = Promise.resolve();
  /** Nobody waits for it: a slow disk must not hold up the next look. `first`: has to be on the disk before. */
  private writeTerminal(first?: Promise<void>): void {
    this.terminalWrites = this.terminalWrites
      .then(() => first)
      .then(async () => {
        await mkdir(this.o.store.dir, { recursive: true });
        await replace(this.terminalFile, JSON.stringify(Object.fromEntries([...this.terminal].map(([cli, { hash, at }]) => [cli, { hash, at }]))));
      })
      .catch((e: unknown) => console.warn(`[core] terminal.json: ${e instanceof Error ? e.message : String(e)}`));
  }

  private readonly looking = new Set<string>();

  /** Who the terminal is signed in as now; no answer in time = undefined. */
  private askTerminal(slot: CredentialSlot): Promise<string | undefined> {
    return Promise.race([slot.sharedKey!().catch(() => undefined), new Promise<undefined>((r) => setTimeout(r, SHARED_KEY_MS, undefined).unref())]);
  }

  /** The terminal is `key`, asked at `at`. In use = the CLI runs on that login: someone else than before means another account since then. */
  private async sawTerminal(cli: string, key: string | undefined, at: number, inUse: boolean): Promise<void> {
    await this.readTerminal();
    const last = this.terminal.get(cli);
    if (!key || (last && at < last.at)) return;
    const hash = createHash("sha256").update(key).digest("hex");
    this.terminal.set(cli, { key, hash, at });
    let gone: Promise<void> | undefined;
    if (last && last.hash !== hash) {
      if (inUse) this.o.host.accountTimes.changed(cli, last.key, key, last.at);
      this.o.host.accountTimes.changed(keyOf(cli, SHARED), last.key, key, last.at);
      // On the disk before the new name is: cut short here, the next look finds it out again.
      gone = this.o.host.terminalChanged(cli);
      if (inUse || this.o.host.onTerminal(cli)) this.o.onTerminalChanged?.(cli);
    }
    this.writeTerminal(gone);
  }

  /** The user may sign in to another account in the terminal while its login is used: no switch tells. Asked after each turn, and before a chat goes on by itself. `anyway`: also when nothing runs on it. */
  async lookAtTerminal(cli: string, anyway = false): Promise<void> {
    const slot = this.o.slots[cli];
    if (!slot?.sharedKey || slot.unsupported || this.switching.has(cli)) return;
    const at = Date.now();
    const inUse = (await slot.usesShared?.()) === true;
    if (!inUse && !anyway && !this.o.host.onTerminal(cli)) return;
    await this.sawTerminal(cli, await this.askTerminal(slot), at, inUse);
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

  /** A switch of `cli` is under way. */
  isSwitching(cli: string): boolean {
    return this.switching.has(cli);
  }

  /** Can a chat still run on this account? */
  async has(cli: string, id: string): Promise<boolean> {
    return id === SHARED || (await this.o.store.list(cli)).some((e) => e.id === id);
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

  /** Who a chat of `cli` runs as: its own choice `id`, else the account in use. `ask`: a shared login may be asked of the CLI itself. */
  async runsAs(cli: string, id?: string, ask = true): Promise<AccountNow | undefined> {
    const slot = this.o.slots[cli];
    if (!slot || slot.unsupported) return undefined;
    if (id === SHARED || (id === undefined && (await slot.usesShared?.()))) {
      const { key: _key, ...who } = (ask ? await slot.sharedWho?.() : undefined) ?? {};
      return { from: "terminal", ...who };
    }
    const entries = await this.o.store.list(cli);
    const data = id === undefined ? await slot.read() : null;
    const who = data ? this.who(slot, data) : null;
    const e = entries.find((x) => (id === undefined ? x.key === who?.key : x.id === id));
    const email = e?.email ?? who?.email;
    return e || who ? { from: "saved", ...(email ? { email } : {}), ...(e ? { label: e.label } : {}) } : undefined;
  }

  /** What is known of the accounts of `cli` besides who they are, by id (T-438). A profile of somebody else is none. */
  async profiles(c: CliAccounts): Promise<Record<string, AccountProfile>> {
    const slot = this.o.slots[c.cli];
    if (!slot?.profile) return {};
    const entries = c.accounts.length ? await this.o.store.list(c.cli) : [];
    const ask = [...(c.shared && !c.shared.signedOut ? [{ id: SHARED, folder: null, email: c.shared.email }] : []), ...entries.flatMap((e) => (e.folder ? [{ id: e.id, folder: e.folder, email: e.email }] : []))];
    const got = await Promise.all(
      ask.map(async ({ id, folder, email }) => {
        const p: AccountProfile = await slot.profile!(folder).catch(() => ({}));
        return [id, p.email && email && p.email.toLowerCase() !== email.toLowerCase() ? {} : p] as const;
      }),
    );
    return Object.fromEntries(got);
  }

  /** `ask` as in `runsAs`. */
  async list(ask = true): Promise<{ available: boolean; clis: CliAccounts[] }> {
    const available = this.o.store.vault.ready;
    const clis: CliAccounts[] = [];
    for (const [cli, slot] of Object.entries(this.o.slots)) {
      const login = this.logins.get(cli);
      const base = { cli, busy: this.o.host.cliBusy(cli), accounts: [] as AccountView[], ...(login ? { login: loginView(login) } : {}) };
      const reason = slot.unsupported;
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
          ({ secret }) => slot.usable?.(secret) === false,
          () => true,
        );
        accounts.push({ id: e.id, label: e.label, ...(e.email ? { email: e.email } : {}), active: e.id === activeId, ...(broken ? { broken } : {}) });
      }
      let shared: { shared?: SharedView } = {};
      if (slot.usesShared) {
        const { key, ...who } = (ask ? await slot.sharedWho?.() : undefined) ?? {};
        const same = key ? entries.find((e) => e.key === key)?.id : undefined;
        shared = { shared: { active: await slot.usesShared(), ...who, ...(same ? { same } : {}) } };
      }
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
    const gate = this.o.gates[cli];
    if (!gate) throw new AccountError("unsupported", `no gate for ${cli}`);
    if (this.removing.get(cli) === id) throw new AccountError("busy", "this account is being removed");
    // Read the target first: a broken saved copy fails here, before anything is closed.
    if (id === SHARED && !slot.useShared) throw new AccountError("not_found", "no such account");
    const saved = id === SHARED ? undefined : await this.o.store.get(cli, id).catch((e: unknown) => {
      throw e instanceof AccountsUnavailable ? new AccountError("unavailable", e.message) : new AccountError("not_found", "no such account");
    });
    if (saved && slot.usable?.(saved.secret) === false) throw new AccountError("not_logged_in", "this account was saved by an older version: sign in to it again");
    if (this.switching.has(cli)) throw new AccountError("switching", `an account switch of ${cli} is already running`);
    return this.locked(cli, () => this.switchLocked(cli, id, slot, gate));
  }

  private async switchLocked(cli: string, id: string, slot: CredentialSlot, gate: CliGate): Promise<{ ok: true; account: AccountView }> {
    if (this.removing.get(cli) === id) throw new AccountError("busy", "this account is being removed");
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
      if (!now && slot.sharedKey) await this.sawTerminal(cli, was, asked, true);
      const left = now ? this.who(slot, now)?.folder : undefined;
      if (id === SHARED) await slot.useShared!();
      // Read again: when the login in use is the target itself, it was just saved fresher than before.
      else await slot.write((await this.o.store.get(cli, id)).secret);
      is = await slot.read().then(keyOf, () => undefined);
      if (id === SHARED && now && slot.sharedKey) await this.sawTerminal(cli, is, asked, false);
      // Another account too: the newer login is in the store, and `saveBack` must not undo what the user chose.
      this.fresh.delete(cli);
      // The folder just left may be the one from before a new sign-in: no account names it, and it still holds a login.
      if (slot.dropFolder && left && !(await this.o.store.list(cli)).some((e) => e.folder === left)) await slot.dropFolder(left).catch(() => undefined);
    } finally {
      gate.open();
      this.switching.delete(cli);
    }
    this.o.host.accountTimes.changed(cli, was, is);
    this.o.host.accountSwitched(cli, id);
    // A sign-in may stay open for minutes: what it says at its end is of now.
    const open = this.logins.get(cli)?.saved;
    if (open) open.account = { ...open.account, active: open.account.id === id };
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
   * `emit` gets the sign-in URL, then done / failed. Returns at once with the login id. When the provider wants the account verified
   * first (T-421), the sign-in stays open: `verifyLink`, then `goOn` asks the AI again, or signs in once more when no login was saved. `expect`: only the account with this email will do.
   */
  async add(cli: string, emit: (ev: LoginEvent) => void, expect?: string): Promise<{ login_id: string }> {
    this.need();
    const slot = this.slot(cli);
    if (!slot.homeVar || !(slot.fileName || slot.newFolder)) throw new AccountError("unsupported", `${cli} has no login command here`);
    await this.swept.catch(() => undefined);
    const folder = await slot.newFolder?.();
    if (this.logins.has(cli)) {
      await folder?.drop().catch(() => undefined);
      throw new AccountError("login_running", `a login for ${cli} is already open`);
    }
    if (this.removing.has(cli)) {
      await folder?.drop().catch(() => undefined);
      throw new AccountError("busy", "an account is being removed: try again");
    }
    const login: Login = { id: randomUUID(), emit, ...(expect && slot.demand ? { expect } : {}) };
    this.logins.set(cli, login);
    this.signIn(cli, slot, login, folder);
    return { login_id: login.id };
  }

  /** Runs the login command for `login`: the first time, and again once the user verified the account. */
  private signIn(cli: string, slot: CredentialSlot, login: Login, folder?: LoginFolder): void {
    const tell = (ev: LoginStep) => login.emit({ cli, login_id: login.id, ...ev });
    const run = (login.run = runLogin({
      cli,
      accountsDir: this.o.store.dir,
      homeVar: slot.homeVar!,
      ...(slot.fileName ? { fileName: slot.fileName } : {}),
      ...(slot.otherFiles ? { otherFiles: slot.otherFiles } : {}),
      ...(folder ? { folder } : {}),
      ...(slot.loginEnv ? { loginEnv: (dir: string) => slot.loginEnv!(dir) } : {}),
      ...(slot.adopt ? { adopt: (dir: string, data: Buffer) => slot.adopt!(dir, data) } : {}),
      ...(slot.demand ? { demand: (said: string) => slot.demand!(said) } : {}),
      ...(this.o.env ? { env: this.o.env } : {}),
      ...(this.o.loginSpawn ? { spawnFn: this.o.loginSpawn } : {}),
      ...(this.o.killTree ? { kill: this.o.killTree } : {}),
      ...(this.o.loginTimeoutMs ? { timeoutMs: this.o.loginTimeoutMs } : {}),
      onUrl: (url) => {
        login.url = url;
        tell({ status: "url", url });
      },
    }));
    void run.done
      .then(async (out): Promise<LoginStep | undefined> => {
        if (!out.ok) {
          if (out.reason === "verify" && login.cancelled) return { status: "failed", reason: "cancelled" };
          if (out.reason === "verify") return void this.hold(login, tell, out.link);
          if (out.reason !== "cancelled") console.warn(`[core] ${cli} login ${out.reason}: ${out.detail ?? ""}`);
          return { status: "failed", reason: out.reason, ...(out.detail ? { detail: out.detail } : {}) };
        }
        const who: Identity = this.who(slot, out.data) ?? { key: `${cli}:unknown:${Date.now()}` };
        // Another account, or nobody can say which: the one it is about is not verified by that, and nothing is saved.
        if (login.expect && who.email?.toLowerCase() !== login.expect.toLowerCase()) return { status: "failed", reason: "other_account", detail: login.expect };
        const account = await this.locked(cli, async (): Promise<AccountView> => {
          const now = await slot.read().catch(() => null);
          const inUse = (now ? this.who(slot, now)?.key : await slot.chosen?.()) === who.key;
          const known = await this.o.store.byKey(cli, who.key);
          const old = known?.folder;
          if (old && who.folder && old !== who.folder) await slot.succeed?.(old, who.folder).catch(() => undefined);
          const e = await this.o.store.put(cli, who, out.data);
          // Signed in to again in a new folder: the old one goes, unless an AI may still run in it (the next start's sweep takes it then).
          const held = known && (!old || old !== who.folder) && this.o.host.renewed(cli, e.id);
          if (old && old !== who.folder && !inUse && !held) await slot.dropFolder?.(old).catch(() => undefined);
          if (inUse) this.fresh.set(cli, e.id);
          return { id: e.id, label: e.label, ...(e.email ? { email: e.email } : {}), active: inUse };
        });
        // The account in use was logged in to again: put the new login in place now, or after the running turn.
        if (account.active) await this.switch(cli, account.id).catch(() => undefined);
        this.o.audit?.("account_add", { cli, label: account.label });
        if (!slot.demand || !this.o.answers) return { status: "done", account };
        login.saved = { account, secret: out.data, check: UNVERIFIED };
        return this.ask(cli, slot, login, tell);
      })
      .catch((e: unknown): LoginStep => ({ status: "failed", reason: e instanceof Error ? e.message : String(e) }))
      .then((last) => last && this.finish(cli, login, last));
  }

  /** The last word on `login`. An account that is saved stays: what did not come about is that it is verified. */
  private finish(cli: string, login: Login, last: LoginStep): void {
    this.logins.delete(cli);
    const said: LoginStep = last.status === "failed" && login.saved ? { status: "done", account: login.saved.account, check: login.saved.check } : last;
    login.emit({ cli, login_id: login.id, ...said });
  }

  /** Whether the AI answers on the login just saved. */
  private async ask(cli: string, slot: CredentialSlot, login: Login, tell: (ev: LoginStep) => void): Promise<LoginStep | undefined> {
    const saved = login.saved!;
    const { account, secret } = saved;
    login.checking = true;
    delete login.url;
    tell({ status: "checking", account });
    const { check, link } = await this.o.answers!(cli, secret);
    delete login.checking;
    saved.check = check;
    // Verified by now: what was refused on this account while the user was at it is over, so all of it starts anew.
    if (check.state === "ok" && login.again && (await slot.chosen?.()) === this.who(slot, secret)?.key) {
      this.fresh.set(cli, account.id);
      await this.switch(cli, account.id).catch(() => undefined);
    }
    // Without a page there is nothing to do here, unless the user was at one: then asking again later may be all it takes.
    if (check.state === "ok" || login.cancelled || !(link || (login.visited && check.why === "verify"))) return { status: "done", account: saved.account, check };
    return void this.hold(login, tell, link);
  }

  /** The account has to be verified first: the link waits here, in memory only, until the user goes on, cancels, or it is too old. */
  private hold(login: Login, tell: (ev: LoginStep) => void, link?: string): void {
    delete login.run;
    delete login.url;
    if (login.saved) login.saved.check = UNVERIFIED;
    const step = (login.verify = {
      ...(link ? { link } : {}),
      opened: false,
      expires: setTimeout(() => {
        if (login.verify !== step || !step.link) return;
        delete step.link;
        tell({ status: "verify", ...verifyView(login, step) });
      }, this.o.loginTimeoutMs ?? LOGIN_TIMEOUT_MS).unref(),
    } as NonNullable<Login["verify"]>);
    tell({ status: "verify", ...verifyView(login, step) });
  }

  /** The page to verify the account at, for the one who opens it in the browser now; the user asked for it. */
  verifyLink(cli: string, id: string): { url: string } {
    const login = this.logins.get(cli);
    if (login?.id !== id || !login.verify?.link) throw new AccountError("no_link", "that page can no longer be opened: sign in once more");
    login.verify.opened = true;
    this.o.audit?.("account_verify_page", { cli });
    login.emit({ cli, login_id: id, status: "verify", ...verifyView(login, login.verify) });
    return { url: login.verify.link };
  }

  /** The user is done on that page, or has none: ask the AI again, or sign in once more when nothing is saved. Asked twice, the first counts. */
  goOn(cli: string, id: string): { ok: true } {
    const login = this.logins.get(cli);
    if (login?.id !== id || !login.verify) return { ok: true };
    clearTimeout(login.verify.expires);
    login.again = true;
    if (login.verify.opened) login.visited = true;
    delete login.verify;
    const slot = this.slot(cli);
    if (!login.saved) this.signIn(cli, slot, login);
    else
      void this.ask(cli, slot, login, (ev) => login.emit({ cli, login_id: id, ...ev }))
        .catch((e: unknown): LoginStep => ({ status: "failed", reason: e instanceof Error ? e.message : String(e) }))
        .then((last) => last && this.finish(cli, login, last));
    return { ok: true };
  }

  /** `id`: that sign-in only, not one opened since. */
  addCancel(cli: string, id?: string): { ok: true } {
    const login = this.logins.get(cli);
    if (!login || (id !== undefined && login.id !== id)) return { ok: true };
    login.cancelled = true;
    login.run?.cancel();
    if (!login.verify) return { ok: true };
    clearTimeout(login.verify.expires);
    this.finish(cli, login, { status: "failed", reason: "cancelled" });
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

  /**
   * Forget Studio's copy; the CLI's own login is not touched (logging out could revoke the token). Never while a sign-in of this CLI is
   * open, nor the other way round: it saves an account and puts it in use, so one of the two would undo the other (T-422).
   */
  async remove(cli: string, id: string): Promise<{ ok: true }> {
    this.need();
    if (this.logins.has(cli)) throw new AccountError("login_running", "a sign-in is open: finish or cancel it first, then remove the account");
    if (this.removing.has(cli)) throw new AccountError("busy", "another account is being removed: try again");
    this.removing.set(cli, id);
    try {
      return await this.removeNow(cli, id);
    } finally {
      this.removing.delete(cli);
    }
  }

  /** Throws when `id` cannot be chosen for one chat of `cli`: only where each account has a folder of its own (T-418.2). */
  async choosable(cli: string, id: string): Promise<void> {
    this.need();
    const slot = this.slot(cli);
    if (!slot.newFolder) throw new AccountError("unsupported", `every chat of ${cli} runs on the same account`);
    if (this.removing.get(cli) === id) throw new AccountError("busy", "this account is being removed");
    if (id === SHARED) return;
    const entry = (await this.o.store.list(cli)).find((e) => e.id === id);
    if (!entry) throw new AccountError("not_found", "no such account");
    if (!entry.folder) throw new AccountError("not_logged_in", "this account was saved by an older version: sign in to it again");
  }

  /** The account in use, by the id a chat would choose it with. */
  async inUse(cli: string): Promise<string | undefined> {
    const slot = this.slot(cli);
    const data = await slot.read();
    if (!data) return (await slot.usesShared?.()) ? SHARED : undefined;
    const who = this.who(slot, data);
    return who ? (await this.o.store.byKey(cli, who.key))?.id : undefined;
  }

  /** Has `cli` no login it could run on? undefined = nobody can say now. `fresh` as in `CredentialSlot.sharedWho`. */
  async signedOut(cli: string, fresh = false): Promise<boolean | undefined> {
    const slot = this.o.slots[cli];
    if (!slot || slot.unsupported) return false;
    if (this.switching.has(cli)) return undefined;
    if (await slot.usesShared?.()) return slot.sharedWho ? (await slot.sharedWho(fresh)).signedOut === true : undefined;
    if (await slot.read()) return false;
    // It may have been caught while it was written.
    await new Promise((r) => setTimeout(r, 300));
    return !this.switching.has(cli) && !(await slot.usesShared?.()) ? (await slot.read()) === null : undefined;
  }

  /** The accounts `cli` could be put on instead of the one in use: not that same one under its other name (T-437.1). Studio: `QuotaBar.tsx` → `otherAccounts`. */
  async others(cli: string): Promise<Array<{ id: string; label?: string; email?: string }>> {
    const c = (await this.list()).clis.find((x) => x.cli === cli);
    if (!c?.supported) return [];
    const { shared } = c;
    const twin = c.accounts.find((a) => a.id === shared?.same);
    return [
      ...(shared && !shared.active && !shared.signedOut && (!twin || (twin.broken && !twin.active)) ? [{ id: SHARED, ...(shared.email ? { email: shared.email } : {}) }] : []),
      ...c.accounts.flatMap((a) => (a.active || a.broken || (shared?.active && a === twin) ? [] : [{ id: a.id, label: a.label, ...(a.email ? { email: a.email } : {}) }])),
    ];
  }

  private async removeNow(cli: string, id: string): Promise<{ ok: true }> {
    const slot = this.o.slots[cli];
    const left = this.o.host.leave(cli, id);
    if (!left) throw new AccountError("busy", "a chat is using this account: wait for it to finish");
    try {
      // A switch that began before the removal ends first: it may have put this account in use.
      await this.locked(cli, async () => undefined);
      await left.closed;
      return await this.forget(cli, id, slot);
    } finally {
      left.over();
    }
  }

  private async forget(cli: string, id: string, slot: CredentialSlot | undefined): Promise<{ ok: true }> {
    // Where the login in use is Studio's own copy too, forgetting it means leaving it first.
    if (slot?.useShared && !slot.unsupported && (await this.list()).clis.find((c) => c.cli === cli)?.accounts.some((a) => a.id === id && a.active)) await this.switch(cli, SHARED);
    const folder = (await this.o.store.list(cli)).find((e) => e.id === id)?.folder;
    await this.o.store.remove(cli, id).catch(() => {
      throw new AccountError("not_found", "no such account");
    });
    this.o.host.removed(cli, id);
    // One that just ended for any reason (this removal, a chat that took another account) would write its login back.
    if (folder && this.o.lingerMs?.[cli]) await new Promise((r) => setTimeout(r, this.o.lingerMs![cli]));
    // One that cannot go now (a file still open) goes at the next start.
    if (folder) await slot?.dropFolder?.(folder).catch(() => undefined);
    if (this.lastIn.get(cli) === id) this.lastIn.delete(cli);
    if (this.fresh.get(cli) === id) this.fresh.delete(cli);
    this.o.audit?.("account_remove", { cli });
    return { ok: true };
  }
}
