// Which account each AI is on, by the id a chat would choose it with (T-418.3): what is known of a usage limit belongs to an account.
// Kept here so that it can be read at once; `accounts/accounts.ts` has the files.

/** Id of the login a CLI shares with the terminal, and of an AI without saved accounts. */
export const TERMINAL = "shared";

/** An AI on one of its accounts. */
export interface On {
  cli: string;
  account: string;
  /** Of something that began earlier: who the terminal was then (`AccountsInUse.person`). */
  since?: number | undefined;
}
/** An AI alone = on the account in use when it is read. */
export type OnOrCli = On | string;

/** Of an account nobody could name yet: what an older version kept, or what came before the files were read. */
export const UNNAMED = "";

export class AccountsInUse {
  private readonly now = new Map<string, string>();
  private readonly atStart = new Map<string, string>();
  /** Times somebody else was seen signed in in the terminal: an added account is always one person, the terminal is a place. */
  private readonly persons = new Map<string, number>();

  /** `asked`: AIs whose account is told later (`named`). */
  constructor(asked: Iterable<string> = []) {
    for (const cli of asked) this.now.set(cli, UNNAMED);
  }

  of(cli: string): string {
    return this.now.get(cli) ?? TERMINAL;
  }

  /** Read at the start: from now on `UNNAMED` is this one. False: the user chose another one meanwhile. */
  named(cli: string, id: string): boolean {
    if (this.of(cli) !== UNNAMED) return false;
    this.now.set(cli, id);
    this.atStart.set(cli, id);
    return true;
  }

  /** Which person the terminal's login is of, as a number that only tells two apart. */
  person(cli: string): number {
    return this.persons.get(cli) ?? 0;
  }

  terminalChanged(cli: string): void {
    this.persons.set(cli, this.person(cli) + 1);
  }

  /** It began on the login of whoever was in the terminal before: what it says is about nobody here any more. */
  former(x: OnOrCli): boolean {
    return typeof x !== "string" && x.since !== undefined && this.on(x).account === TERMINAL && x.since !== this.person(x.cli);
  }

  switched(cli: string, id: string): void {
    this.now.set(cli, id);
  }

  on(x: OnOrCli): On {
    if (typeof x === "string") return { cli: x, account: this.of(x) };
    if (x.account !== UNNAMED) return x;
    return { cli: x.cli, account: this.atStart.get(x.cli) ?? (this.now.has(x.cli) ? UNNAMED : TERMINAL) };
  }

  key(x: OnOrCli): string {
    const { cli, account } = this.on(x);
    return keyOf(cli, account);
  }
}

export const keyOf = (cli: string, account: string) => `${cli}:${account}`;
