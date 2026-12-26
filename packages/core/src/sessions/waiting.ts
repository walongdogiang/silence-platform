// Messages of the phone on their way to the AI (T-327.6): in order, and on the disk until the AI has them, so that neither a turn that
// still runs nor a restart of the core loses one without a word. Which may go out is decided in `manager.ts`.
import { mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";

/**
 * Why a message does not go out by itself any more: the user pressed Stop · the turn before it, or its own start, failed · a plan waits
 * for an answer · the chat or 5ilence was closed · the user took the right to write away from the phone.
 */
export type HeldWhy = "stopped" | "failed" | "plan" | "closed" | "off";

export interface WaitingMessage {
  /** The phone's `request_id`. */
  id: string;
  text: string;
  /** How many; they stay on the disk. */
  images: number;
  at: number;
  /** `code`: why its start failed (`PhoneErrorCode` of `packages/protocol`). */
  held?: { why: HeldWhy; code?: string };
  /** Not on the disk yet: neither it nor a later one goes out. */
  saving?: true;
  /** Clients were shown it. One that goes out at once never was in line for them. */
  told?: true;
}

/** What a client sees of one. */
export type ShownWaiting = { id: string; text: string; images?: number; at: number; held?: { why: HeldWhy; code?: string } };

/** More than this for one chat is refused. */
export const WAITING_MAX = 10;
export const REQUEST_ID = /^[0-9a-f-]{8,64}$/;
const SAFE_CHAT = /^[A-Za-z0-9._-]{1,128}$/;

type Stored = { id: string; text: string; images: string[]; at: number };

function parse(raw: string): Stored | null {
  try {
    const m = JSON.parse(raw) as Partial<Stored> | null;
    if (typeof m?.id !== "string" || !REQUEST_ID.test(m.id) || typeof m.text !== "string" || typeof m.at !== "number") return null;
    return { id: m.id, text: m.text, images: Array.isArray(m.images) ? m.images.filter((x) => typeof x === "string") : [], at: m.at };
  } catch {
    return null;
  }
}

export class Waiting {
  private readonly dir: string;
  private readonly chats = new Map<string, WaitingMessage[]>();
  /** Reads and writes of one file, one after the other. */
  private readonly writes = new Map<string, Promise<unknown>>();
  private loading: Promise<void> | null = null;
  private last = 0;

  constructor(dataDir: string) {
    this.dir = path.join(dataDir, "waiting");
  }

  /** What an earlier run left, all of it held: nothing runs by itself after a restart. Wait for it before the first use. */
  ready(): Promise<void> {
    return (this.loading ??= this.load());
  }

  private async load(): Promise<void> {
    for (const chat of await readdir(this.dir).catch(() => [] as string[])) {
      if (!SAFE_CHAT.test(chat)) continue;
      const found: WaitingMessage[] = [];
      for (const f of await readdir(path.join(this.dir, chat)).catch(() => [] as string[])) {
        const m = f.endsWith(".json") ? parse(await readFile(path.join(this.dir, chat, f), "utf8").catch(() => "")) : null;
        if (m) found.push({ ...m, images: m.images.length, held: { why: "closed" } });
      }
      if (!found.length) continue;
      found.sort((a, b) => a.at - b.at);
      this.last = Math.max(this.last, found.at(-1)!.at);
      this.chats.set(chat, found);
    }
  }

  of(chat: string): readonly WaitingMessage[] {
    return this.chats.get(chat) ?? [];
  }

  find(chat: string, id: string): WaitingMessage | undefined {
    return this.of(chat).find((m) => m.id === id);
  }

  shown(chat: string): ShownWaiting[] {
    return this.of(chat).map(({ id, text, images, at, held }) => ({ id, text, ...(images ? { images } : {}), at, ...(held ? { held } : {}) }));
  }

  /** The chats that have some. */
  ids(): string[] {
    return [...this.chats.keys()];
  }

  /** The first that may go out. */
  next(chat: string): WaitingMessage | undefined {
    const m = this.of(chat).find((x) => !x.held);
    return m?.saving ? undefined : m;
  }

  /** In line at once; resolved when it is on the disk. A write that fails takes it out again and throws. */
  async add(chat: string, id: string, text: string, images: string[]): Promise<WaitingMessage> {
    this.last = Math.max(Date.now(), this.last + 1);
    const m: WaitingMessage = { id, text, images: images.length, at: this.last, saving: true };
    this.put(chat, m);
    try {
      await this.turn(chat, id, async () => {
        const file = this.file(chat, id);
        await mkdir(path.dirname(file), { recursive: true });
        await writeFile(`${file}.tmp`, JSON.stringify({ id, text, images, at: m.at } satisfies Stored), "utf8");
        await rename(`${file}.tmp`, file);
      });
    } catch (e) {
      this.take(chat, id);
      throw e;
    }
    delete m.saving;
    return m;
  }

  /** Data URLs of one. Throws when its file is gone or broken: a message must not go out without the pictures it is about. */
  async images(chat: string, id: string): Promise<string[]> {
    const m = parse(await this.turn(chat, id, () => readFile(this.file(chat, id), "utf8")));
    if (!m) throw new Error("the pictures of this message cannot be read any more");
    return m.images;
  }

  /** Out of the line; its file stays until `forget`. */
  take(chat: string, id: string): WaitingMessage | undefined {
    const m = this.find(chat, id);
    if (!m) return undefined;
    const rest = this.of(chat).filter((x) => x !== m);
    if (rest.length) this.chats.set(chat, rest);
    else this.chats.delete(chat);
    return m;
  }

  /** At its place by age: one that was taken and could not go out comes back in front of the later ones. */
  put(chat: string, m: WaitingMessage): void {
    this.chats.set(chat, [...this.of(chat).filter((x) => x.id !== m.id), m].sort((a, b) => a.at - b.at));
  }

  /** The AI has it, or nobody wants it any more. Never rejects: a file left behind is shown again after a restart, held. */
  async forget(chat: string, id: string): Promise<void> {
    await this.turn(chat, id, () => rm(this.file(chat, id), { force: true })).catch(() => undefined);
  }

  /** Those not held yet stay where they are until the user says otherwise. How many there were. */
  hold(chat: string, why: HeldWhy): number {
    const free = this.of(chat).filter((m) => !m.held);
    for (const m of free) m.held = { why };
    return free.length;
  }

  /** The chat is deleted. */
  async clear(chat: string): Promise<void> {
    if (!SAFE_CHAT.test(chat)) return;
    this.chats.delete(chat);
    await Promise.allSettled([...this.writes].filter(([k]) => k.startsWith(`${chat}/`)).map(([, p]) => p));
    await rm(path.join(this.dir, chat), { recursive: true, force: true }).catch(() => undefined);
  }

  private file(chat: string, id: string): string {
    if (!SAFE_CHAT.test(chat) || !REQUEST_ID.test(id)) throw new Error("invalid id of a waiting message");
    return path.join(this.dir, chat, `${id}.json`);
  }

  private turn<T>(chat: string, id: string, fn: () => Promise<T>): Promise<T> {
    const key = `${chat}/${id}`;
    const run = (this.writes.get(key) ?? Promise.resolve()).catch(() => undefined).then(fn);
    this.writes.set(key, run);
    const end = () => void (this.writes.get(key) === run && this.writes.delete(key));
    run.then(end, end);
    return run;
  }
}
