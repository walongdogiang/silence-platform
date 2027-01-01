// The AI the phone picked for a chat that stopped at a usage limit (T-415.5): kept until Studio's page has taken it, so that its picker shows
// the AI that works there, also when the page or the core was not there in between. How the message goes out is in `manager.ts`.
import { readFileSync } from "node:fs";
import { mkdir, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import type { ChatRecord } from "../store/chatLog.js";
import { whyFailed } from "./common.js";

/** `request`: the `request_id` of the tap. */
export type PhonePick = { cli: string; request: string };
/** `sure`: its message is in the chat. Until then the pick `before` it, if any, is the one that counts. */
type Row = PhonePick & { sure?: true; before?: PhonePick };

type Answer = { ok: true; turn: number };

export interface PickHost {
  dataDir: string;
  read(chat: string): Promise<ChatRecord[]>;
  /** The message is in the chat: from now on the chat runs on this AI. */
  picked(chat: string, pick: PhonePick): void;
}

const isPick = (x: unknown): x is PhonePick => typeof (x as PhonePick | null)?.cli === "string" && typeof (x as PhonePick).request === "string";

export class PhonePicks {
  private readonly rows = new Map<string, Row>();
  private readonly answers = new Map<string, Answer>();
  private readonly file: string;
  private writing: Promise<void> = Promise.resolve();
  private readonly loaded: Promise<void>;

  constructor(private readonly o: PickHost) {
    this.file = path.join(o.dataDir, "phone-picks.json");
    try {
      const all = JSON.parse(readFileSync(this.file, "utf8")) as Record<string, unknown> | null;
      for (const [chat, r] of Object.entries(all ?? {})) if (isPick(r)) this.rows.set(chat, r);
    } catch {
      /* none yet, or broken: Studio keeps the AI it shows */
    }
    this.loaded = this.settleOld();
  }

  /** The core ended on the way: the chat itself tells whether the message got there. */
  private async settleOld(): Promise<void> {
    for (const [chat, r] of [...this.rows]) {
      if (r.sure) continue;
      const there = (await this.o.read(chat).catch(() => [])).some((m) => m.type === "user" && m.request === r.request && !m.undelivered);
      if (this.rows.get(chat) !== r) continue;
      if (there) this.rows.set(chat, { cli: r.cli, request: r.request, sure: true });
      else this.back(chat, r);
      this.later();
    }
  }

  ready(): Promise<void> {
    return this.loaded;
  }

  private save(): Promise<void> {
    const text = JSON.stringify(Object.fromEntries(this.rows));
    const run = this.writing
      .catch(() => undefined)
      .then(async () => {
        await mkdir(path.dirname(this.file), { recursive: true });
        await writeFile(`${this.file}.tmp`, text, "utf8");
        await rename(`${this.file}.tmp`, this.file);
      });
    this.writing = run;
    run.catch((e: unknown) => console.warn(`[core] phone-picks.json: ${whyFailed(e)}`));
    return run;
  }

  private later(): void {
    void this.save().catch(() => undefined);
  }

  /** Everything written so far is on the disk. */
  settle(): Promise<void> {
    return this.writing.catch(() => undefined);
  }

  private back(chat: string, r: Row): void {
    if (r.before) this.rows.set(chat, { ...r.before, sure: true });
    else this.rows.delete(chat);
  }

  /** On the disk before the message goes out. Throws when it cannot be written. */
  async begin(chat: string, pick: PhonePick): Promise<void> {
    const now = this.of(chat);
    this.rows.set(chat, { ...pick, ...(now ? { before: now } : {}) });
    await this.save();
  }

  /** The message did not get into the chat. */
  undo(chat: string, request: string): void {
    const r = this.rows.get(chat);
    if (!r || r.sure || r.request !== request) return;
    this.back(chat, r);
    this.later();
  }

  /** A message of the user was written into the chat. */
  said(chat: string, m: { request?: string }): void {
    const r = this.rows.get(chat);
    if (!r || r.sure || m.request !== r.request) return;
    const pick = { cli: r.cli, request: r.request };
    this.rows.set(chat, { ...pick, sure: true });
    this.later();
    this.o.picked(chat, pick);
  }

  /**
   * What the tap was answered. It is over with that, whatever became of its turn since: sent again, one that the user stopped while it was
   * still in line must not go out. In memory: after a restart the chat tells of those that did go out.
   */
  answered(chat: string, request: string): Answer | undefined {
    return this.answers.get(`${chat} ${request}`);
  }

  answer(chat: string, request: string, a: Answer): Answer {
    this.answers.set(`${chat} ${request}`, a);
    return a;
  }

  /** Studio's page shows it now (`request`), or the user sent a message there, whose AI counts: no tap is on its way then. */
  taken(chat: string, request?: string): void {
    const r = this.rows.get(chat);
    if (request === undefined || (r?.sure && r.request === request)) return this.drop(chat);
    if (r?.before?.request !== request) return;
    delete r.before;
    this.later();
  }

  drop(chat: string): void {
    if (this.rows.delete(chat)) this.later();
  }

  /** What Studio's page has not taken yet. */
  of(chat: string): PhonePick | undefined {
    const r = this.rows.get(chat);
    return r?.sure ? { cli: r.cli, request: r.request } : r?.before;
  }

  all(): Array<{ session_id: string } & PhonePick> {
    return [...this.rows.keys()].flatMap((session_id) => {
      const pick = this.of(session_id);
      return pick ? [{ session_id, ...pick }] : [];
    });
  }

  /** `session.turn_defaults` of a page that has not taken the pick yet: what it says of the AI is old. */
  without(p: Record<string, unknown>): Record<string, unknown> {
    if (typeof p.session_id !== "string" || !this.of(p.session_id)) return p;
    const { cli: _cli, model: _model, effort: _effort, ...rest } = p;
    return rest;
  }
}
