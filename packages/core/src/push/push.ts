// Notices on the user's phone (T-280.10, docs/frontend/phone.md → Notices): which phone gets them, the one that waits to
// be sent, and trying again when the network is down. `<dataDir>/push.json` holds it all, next to `remote.json`.
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { retry } from "../store/retry.js";
import { newKeys, type Notice, type PushKeys, type PushPhone, readPhone, sendPush } from "./webPush.js";

/** Waits between tries, the last one again and again until `GIVE_UP_MS`. */
const WAITS_MS = [10_000, 60_000, 5 * 60_000, 15 * 60_000, 30 * 60_000];
export const GIVE_UP_MS = 12 * 60 * 60_000;

type JobNotice = Exclude<Notice, "test" | "chat" | "halt" | "acct">;

interface Stored {
  keys: PushKeys;
  phone?: PushPhone;
  /** Not delivered to the push service yet. A newer one takes its place, as it does on the phone's screen. */
  waiting?: { what: JobNotice; at: number };
  /** The push service let go of this one: its phone must subscribe anew, not send it again. */
  gone?: string;
  /** Why the last notice did not go out. */
  error?: string;
}

export interface PushOptions {
  dataDir: string;
  /** Phone access is on. */
  allowed: () => boolean;
  /** Tests. */
  send?: typeof sendPush;
}

export class Push {
  private readonly file: string;
  private readonly send: typeof sendPush;
  private state: Stored | null = null;
  private chain: Promise<unknown> = Promise.resolve();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private readonly timers: Partial<Record<"chat" | "halt" | "acct", ReturnType<typeof setTimeout>>> = {};

  constructor(private readonly o: PushOptions) {
    this.file = path.join(o.dataDir, "push.json");
    this.send = o.send ?? sendPush;
  }

  /** `phone`: who gets the notices, seen from the phone that asks; `gone`: its subscription does not work any more. */
  status(endpoint?: string): Promise<{ key: string; phone: "this" | "other" | "none" | "gone" }> {
    return this.with((s) => ({ key: s.keys.publicKey, phone: endpoint !== undefined && s.gone === endpoint ? "gone" : !s.phone ? "none" : s.phone.endpoint === endpoint ? "this" : "other" }));
  }

  /** For Settings → Phone. */
  summary(): Promise<{ on: boolean; error?: string }> {
    return this.with((s) => ({ on: !!s.phone, ...(s.error ? { error: s.error } : {}) }));
  }

  /** This phone gets the notices from now on, instead of the one before. */
  subscribe(subscription: unknown): Promise<void> {
    const phone = readPhone(subscription);
    return this.with(async (s) => {
      if (s.phone?.endpoint === phone.endpoint && s.phone.p256dh === phone.p256dh && s.phone.auth === phone.auth) return;
      s.phone = phone;
      delete s.gone;
      delete s.error;
      await this.save(s);
    });
  }

  /** `endpoint` missing: whichever phone it is (a new pairing code). */
  forget(endpoint?: string): Promise<void> {
    return this.with(async (s) => {
      if (!s.phone || (endpoint !== undefined && s.phone.endpoint !== endpoint)) return;
      this.state = { keys: s.keys };
      clearTimeout(this.timer);
      await this.save(this.state);
    });
  }

  /** A notice right now, for the phone that asks; the answer says what the push service did with it. */
  async test(endpoint: string): Promise<{ ok: true } | { ok: false; error: string }> {
    const s = await this.with((x) => ({ ...x }));
    if (s.phone?.endpoint !== endpoint) return { ok: false, error: "notices are not on for this phone" };
    const r = await this.send(s.keys, s.phone, "test");
    if (r.ok) return { ok: true };
    if (r.gone) {
      await this.with(async (x) => {
        if (x.phone !== s.phone) return;
        delete x.phone;
        delete x.waiting;
        Object.assign(x, { gone: endpoint, error: r.why });
        await this.save(x);
      });
    }
    return { ok: false, error: r.why };
  }

  /** Tell the phone. Never throws: a job must not fail over its notice. */
  async notify(what: JobNotice): Promise<void> {
    if (!this.o.allowed()) return;
    const there = await this.with(async (s) => {
      if (!s.phone) return false;
      s.waiting = { what, at: Date.now() };
      await this.save(s).catch((e: Error) => console.warn(`[core] push: ${e.message}`));
      return true;
    });
    if (there) await this.deliver(0);
  }

  /** At the start of the core: send what the last one could not. */
  async resume(): Promise<void> {
    if (await this.with((s) => !!s.waiting)) await this.deliver(0);
  }

  /**
   * A chat waits for the user (T-327.4). Asked again before every try whether it still does, and not on the disk: no card
   * outlives the core. It does not take the place of a notice about a job. `halt` (T-359): chats were cut off. `acct` (T-417): an account is to be verified. `sent`: called once the push service took it. Never throws.
   */
  async chat(still: () => boolean | Promise<boolean>, what: "chat" | "halt" | "acct" = "chat", sent?: () => Promise<void>, tries = 0): Promise<void> {
    clearTimeout(this.timers[what]);
    const waits = async () => still();
    if (!this.o.allowed() || !(await waits().catch(() => false))) return;
    const { keys, phone } = await this.with((s) => ({ ...s }));
    if (!phone) return;
    const r = await this.send(keys, phone, what);
    if (r.ok) await sent?.().catch((e: Error) => console.warn(`[core] push: ${e.message}`));
    await this.with(async (s) => {
      if (s.phone !== phone) return;
      if (!r.ok && r.retry) {
        clearTimeout(this.timers[what]);
        this.timers[what] = setTimeout(() => void this.chat(still, what, sent, tries + 1), Math.max(WAITS_MS[Math.min(tries, WAITS_MS.length - 1)]!, r.after ?? 0));
        this.timers[what]?.unref?.();
      }
      if (r.ok ? !s.error : s.error === r.why && !r.gone) return;
      if (r.ok) delete s.error;
      else {
        s.error = r.why;
        if (r.gone) {
          delete s.phone;
          s.gone = phone.endpoint;
        }
      }
      await this.save(s).catch((e: Error) => console.warn(`[core] push: ${e.message}`));
    });
  }

  stop(): void {
    for (const t of Object.values(this.timers)) clearTimeout(t);
    clearTimeout(this.timer);
  }

  private async deliver(tries: number): Promise<void> {
    clearTimeout(this.timer);
    const { keys, phone, waiting } = await this.with((s) => ({ ...s }));
    if (!phone || !waiting) return;
    // Asked again before every try: access may have been turned off while the notice waited.
    const r = this.o.allowed() && Date.now() - waiting.at < GIVE_UP_MS ? await this.send(keys, phone, waiting.what) : null;
    await this.with(async (s) => {
      if (s.waiting !== waiting || s.phone !== phone) return; // a newer notice is on its way, or the phone is gone
      if (r && !r.ok && r.retry && Date.now() - waiting.at < GIVE_UP_MS) {
        this.timer = setTimeout(() => void this.deliver(tries + 1), Math.max(WAITS_MS[Math.min(tries, WAITS_MS.length - 1)]!, r.after ?? 0));
        this.timer.unref?.();
        if (s.error === r.why) return;
        s.error = r.why;
      } else {
        delete s.waiting;
        if (r?.ok) delete s.error;
        else if (r) {
          s.error = r.why;
          if (r.gone) {
            delete s.phone;
            s.gone = phone.endpoint;
          }
        }
      }
      await this.save(s).catch((e: Error) => console.warn(`[core] push: ${e.message}`));
    });
  }

  /** One at a time, on the state as it is then. */
  private with<T>(fn: (s: Stored) => T | Promise<T>): Promise<T> {
    const run = this.chain.then(async () => fn((this.state ??= await this.load())));
    this.chain = run.catch(() => undefined);
    return run;
  }

  /** A file that is gone or damaged gives a new key: the phone sees that and offers to turn the notices on again. */
  private async load(): Promise<Stored> {
    try {
      const s = JSON.parse(await readFile(this.file, "utf8")) as Partial<Stored>;
      if (typeof s.keys?.publicKey === "string" && typeof s.keys.privateKey === "string") {
        const phone = s.phone ? readPhone({ endpoint: s.phone.endpoint, keys: s.phone }) : undefined;
        const w = s.waiting;
        return { keys: s.keys, ...(phone ? { phone } : {}), ...(phone && w && ["done", "need", "fail"].includes(w.what) && typeof w.at === "number" ? { waiting: w } : {}), ...(typeof s.gone === "string" ? { gone: s.gone } : {}), ...(typeof s.error === "string" ? { error: s.error } : {}) };
      }
    } catch {
      /* made below */
    }
    return { keys: newKeys() };
  }

  private async save(s: Stored): Promise<void> {
    await mkdir(this.o.dataDir, { recursive: true });
    const tmp = `${this.file}.${process.pid}.tmp`;
    await writeFile(tmp, `${JSON.stringify(s, null, 2)}\n`, { mode: 0o600 });
    await retry(() => rename(tmp, this.file));
  }
}
