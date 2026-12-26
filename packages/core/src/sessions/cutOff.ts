// Chats whose last turn was cut off because 5ilence went away (T-359): a power cut, a crash, a quit in the middle of it.
// `ChatLog.state` says which look like it; here the CLI's own history is asked first, once per run of the core, as a quit
// right after an answer leaves the same trace. Reads only: `backfill` writes when the chat is opened again, by which
// time a CLI that outlived the core has written down all it did.
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Backend } from "../backends/types.js";
import type { ChatEnded } from "../store/chatEnd.js";
import type { ChatLog, ChatRecord, ChatState } from "../store/chatLog.js";
import { planBackfill, readHistory } from "./backfill.js";

/** agy is not asked: its history does not say why it stopped, and reading it starts agy in a folder whose config the user may not have approved. */
const ASKED = new Set(["claude", "codex"]);

const KNOWN_MS = 5_000;

/** A chat for Studio's list of them (`session.cut_off`). */
export interface CutOff {
  session_id: string;
  at: string;
  cli: string;
  /** The message of the user that was cut off, and what the AI answered to it. */
  text: string;
  answers: string[];
}

export interface CutOffsOptions {
  chats: ChatLog;
  backends: Record<string, Backend | undefined>;
  /** Every chat with the folder it works in. */
  list: () => Promise<Array<{ id: string; cwd: string }>>;
}

const lastAsked = (records: ChatRecord[]) => [...records].reverse().find((r): r is ChatRecord & { type: "user" } => r.type === "user" && !r.undelivered);

export class CutOffs {
  private run: Promise<void> | undefined;
  private over = false;
  private readonly seen = new Set<string>();
  /** Turns that were over after all. */
  private readonly finished = new Map<string, number>();
  /** Cut off, with the answers only the CLI had. */
  private readonly found = new Map<string, { turn: number; more: string[] }>();

  constructor(private readonly o: CutOffsOptions) {}

  /** Look for them, once. Never rejects. */
  check(): Promise<void> {
    return (this.run ??= this.look()
      .catch((e: unknown) => console.warn(`[core] chats cut off: ${e instanceof Error ? e.message : String(e)}`))
      .finally(() => (this.over = true)));
  }

  private async look(): Promise<void> {
    for (const { id, cwd } of await this.o.list()) {
      try {
        const st = await this.o.chats.state(id);
        if (st.ended?.cut && !st.archived) await this.ask(id, cwd, st);
      } catch {
        /* a chat that cannot be read hides no other */
      }
      this.seen.add(id);
    }
  }

  private async ask(id: string, cwd: string, st: ChatState): Promise<void> {
    const cli = st.cli ?? "claude";
    const session = st.links.get(cli);
    const backend = this.o.backends[cli];
    let more: string[] = [];
    if (st.open && session && ASKED.has(cli) && backend?.history) {
      const history = await readHistory(backend.history.bind(backend), session, cwd);
      const plan = planBackfill(await this.o.chats.read(id), history, cli);
      if (plan.stop === "end_turn") {
        this.finished.set(id, st.turns);
        return;
      }
      more = plan.records.flatMap((r) => (r.type === "assistant" ? [r.text] : []));
    }
    this.found.set(id, { turn: st.turns, more });
  }

  /** For the phone, which asks once and does not hear of it later: wait for a check under way, but not for long. */
  async known(): Promise<void> {
    if (!this.run || this.over) return;
    let timer: NodeJS.Timeout | undefined;
    await Promise.race([this.run, new Promise<void>((r) => (timer = setTimeout(r, KNOWN_MS)))]);
    clearTimeout(timer);
  }

  /** How the last turn of a chat ended, with what the check found. Nothing while it is not known yet. */
  ended(id: string, st: ChatState | null): ChatEnded | undefined {
    const ended = st?.ended;
    if (!ended?.cut || !st!.open) return ended;
    if (this.finished.get(id) === st!.turns) return { at: ended.at, outcome: "done" };
    return this.run && !this.over && !this.seen.has(id) ? undefined : ended;
  }

  /** Those still cut off. `skip`: a turn runs in it. */
  async list(skip: (id: string) => boolean): Promise<Array<CutOff & { turn: number }>> {
    await this.check();
    const out: Array<CutOff & { turn: number }> = [];
    for (const [id, { turn, more }] of this.found) {
      if (skip(id)) continue;
      const st = await this.o.chats.state(id).catch(() => null);
      if (!st?.ended?.cut || st.archived || st.turns !== turn) continue;
      const records = await this.o.chats.read(id).catch(() => []); // it hides no other
      const user = lastAsked(records);
      if (!user) continue;
      const answers = records.flatMap((r) => (r.type === "assistant" && r.turn === user.turn ? [r.text] : []));
      // Once the chat was opened again its file holds `more` too.
      out.push({ session_id: id, at: st.ended.at, cli: st.cli ?? "claude", text: user.text, answers: [...answers, ...(st.open ? more : [])], turn });
    }
    return out;
  }

  /** When the phone was not told of some of these yet: what to call once it was, so that the next run does not say it again. */
  async news(cuts: Array<{ session_id: string; turn: number }>): Promise<(() => Promise<void>) | null> {
    const file = path.join(this.o.chats.dataDir, "cut-off.json");
    const told: unknown = await readFile(file, "utf8").then(JSON.parse).catch(() => null);
    const before = (typeof told === "object" && told !== null ? told : {}) as Record<string, unknown>;
    if (!cuts.some((c) => before[c.session_id] !== c.turn)) return null;
    return async () => {
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(`${file}.tmp`, JSON.stringify({ ...before, ...Object.fromEntries(cuts.map((c) => [c.session_id, c.turn])) }));
      await rename(`${file}.tmp`, file);
    };
  }
}
