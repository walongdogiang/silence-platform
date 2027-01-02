// Which AIs have no login they could run on (T-437.2), for the AI picker, the bar of a chat and the phone. Asking Claude or agy starts a
// process for about a second, so the last answer is kept and a new one is asked for beside whatever needs it.

export interface SignedOutHost {
  clis: readonly string[];
  /** `fresh`: not an answer that was kept. undefined = nobody can say now: what was known stays. */
  ask(cli: string, fresh: boolean): Promise<boolean | undefined>;
  changed(): void;
}

export class SignedOut {
  private readonly out = new Set<string>();
  private readonly looking = new Map<string, Promise<void>>();
  /** Asked for once more while a look was under way: its answer may be from before whatever changed. */
  private readonly again = new Set<string>();

  constructor(private readonly o: SignedOutHost) {}

  has(cli: string): boolean {
    return this.out.has(cli);
  }

  /** `fresh` as in `SignedOutHost.ask`; an AI that is signed out is always asked anew. */
  look(cli: string, fresh = false): Promise<void> {
    if (!this.o.clis.includes(cli)) return Promise.resolve();
    const now = this.looking.get(cli);
    if (now) {
      this.again.add(cli);
      return now;
    }
    const run = this.run(cli, fresh).finally(() => this.looking.delete(cli));
    this.looking.set(cli, run);
    return run;
  }

  /** Somebody asks who is signed in: what was true some seconds ago will not do. */
  async lookAll(): Promise<void> {
    await Promise.all(this.o.clis.map((cli) => this.look(cli, true)));
  }

  private async run(cli: string, asked: boolean): Promise<void> {
    let is: boolean | undefined;
    let fresh = asked || this.out.has(cli);
    do {
      this.again.delete(cli);
      is = await this.o.ask(cli, fresh).catch(() => undefined);
      fresh = true;
    } while (this.again.has(cli));
    if (is === undefined || is === this.out.has(cli)) return;
    if (is) this.out.add(cli);
    else this.out.delete(cli);
    this.o.changed();
  }
}
