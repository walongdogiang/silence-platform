// When a chat that stopped at a usage limit goes on by itself (T-415.1), by a clock of its own; nothing is really sent.
import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { FAR_MS, type LimitSent, LimitWaits, MAX_EMPTY, MAX_TRIES, type TurnOver } from "./limitWaits.js";

const HOUR = 3600_000;
const MARGIN = 90_000;
const T0 = 1_800_000_000_000;

function setup(o: { dir?: string; now?: number; send?: (chat: string) => LimitSent | Promise<LimitSent> } = {}) {
  const dir = o.dir ?? mkdtempSync(path.join(os.tmpdir(), "limits-"));
  let now = o.now ?? T0;
  let timers: Array<{ at: number; fn: () => void }> = [];
  const sent: string[] = [];
  const said: string[] = [];
  const told: Array<[string, unknown]> = [];
  const limits = new LimitWaits({
    dataDir: dir,
    clock: {
      now: () => now,
      after: (ms, fn) => {
        const t = { at: now + ms, fn };
        timers.push(t);
        return () => void (timers = timers.filter((x) => x !== t));
      },
    },
    send: async (chat, _w, say, still) => {
      const r = (await o.send?.(chat)) ?? "sent";
      if (!still()) return "later";
      if (r === "sent") sent.push(chat), said.push(say);
      return r;
    },
    tell: (chat, w) => void told.push([chat, w]),
  });
  /** Everything that is under way has reached the disk or a wait. */
  const settle = async () => {
    for (let n = 0; n < 4; n++) {
      await limits.settle();
      await new Promise((r) => setTimeout(r, 2));
    }
  };
  /** The clock jumps, as after the PC slept. */
  const go = async (to: number) => {
    now = to;
    for (let due; (due = timers.find((x) => x.at <= now)); ) {
      timers = timers.filter((x) => x !== due);
      due.fn();
      await settle();
    }
  };
  const over = (chat: string, t: Partial<TurnOver> = {}) => limits.ended(chat, { quota: true, turn: 1, cli: "claude", bypass: false, pictures: false, auto: false, ...t });
  const out = (resetsAt?: number, cli = "claude") => limits.note(cli, { type: "quota", status: "exhausted", ...(resetsAt !== undefined ? { resetsAt } : {}) });
  return { limits, settle, dir, sent, said, told, go, over, out, jump: (to: number) => void (now = to), now: () => now };
}

describe("a chat that waits for a limit", () => {
  it("goes on once, a little after the reset", async () => {
    const t = setup();
    t.limits.start();
    t.out(T0 + HOUR);
    t.over("a");
    expect(t.limits.shown("a")).toEqual({ cli: "claude", resets_at: T0 + HOUR, at: T0 + HOUR + MARGIN });
    await t.go(T0 + HOUR + MARGIN - 1);
    expect(t.sent).toEqual([]);
    await t.go(T0 + 3 * HOUR);
    expect(t.sent).toEqual(["a"]);
    expect(t.limits.shown("a")).toBeUndefined();
    expect(t.told.at(-1)).toEqual(["a", null]);
  });

  it("is kept across a restart, catches up when its time has passed, and not a day later", async () => {
    const first = setup();
    first.out(T0 + HOUR);
    first.over("a");
    await first.limits.settle();
    const late = setup({ dir: first.dir, now: T0 + 5 * HOUR });
    expect(late.sent).toEqual([]);
    late.limits.start();
    await late.settle();
    expect(late.sent).toEqual(["a"]);

    const again = setup();
    again.out(T0 + HOUR);
    again.over("a");
    await again.limits.settle();
    const dayLater = setup({ dir: again.dir, now: T0 + HOUR + MARGIN + FAR_MS + 1 });
    dayLater.limits.start();
    await dayLater.settle();
    expect(dayLater.sent).toEqual([]);
    expect(dayLater.limits.shown("a")).toMatchObject({ off: "far" });
  });

  it.each([
    ["the AI did not say when", undefined, {}, "unknown"],
    ["the reset is more than a day away", T0 + FAR_MS + 1, {}, "far"],
    ["the chat is in Bypass", T0 + HOUR, { bypass: true }, "bypass"],
    ["its pictures reached no AI", T0 + HOUR, { pictures: true }, "pictures"],
  ] as const)("waits for the user when %s", async (_name, resets, turn, off) => {
    const t = setup();
    t.limits.start();
    t.out(resets);
    t.over("a", turn);
    expect(t.limits.shown("a")).toMatchObject({ off });
    await t.go(T0 + 3 * FAR_MS);
    expect(t.sent).toEqual([]);
  });

  it("gets its time from a report that comes after the turn", () => {
    const t = setup();
    t.out();
    t.over("a");
    expect(t.limits.shown("a")).toMatchObject({ off: "unknown" });
    t.out(T0 + HOUR);
    expect(t.limits.shown("a")).toEqual({ cli: "claude", resets_at: T0 + HOUR, at: T0 + HOUR + MARGIN });
  });

  it("does not go on after Cancel, an account switch, with another AI picked, or with the switch off", async () => {
    const t = setup();
    t.limits.start();
    t.out(T0 + HOUR);
    t.out(T0 + HOUR, "codex");
    for (const c of ["cancel", "picked"]) t.over(c);
    t.over("account", { cli: "codex" });
    expect(t.limits.off("cancel")).toBe(true);
    expect(t.limits.off("nobody")).toBe(false);
    t.limits.account("codex", "b");
    t.limits.picked("picked", "agy", {});
    expect(t.limits.shown("picked")).toEqual({ cli: "claude", resets_at: T0 + HOUR });
    await t.go(T0 + 2 * HOUR);
    expect(t.sent).toEqual([]);
    expect(t.limits.shown("cancel")).toMatchObject({ off: "cancelled" });
    expect(t.limits.shown("account"), "nothing of the old account").toEqual({ cli: "codex", off: "account" });

    const off = setup();
    off.limits.start();
    off.out(T0 + HOUR);
    off.over("a");
    off.limits.setAuto(false);
    expect(off.limits.goesOn("a")).toBe(false);
    await off.go(T0 + 2 * HOUR);
    expect(off.sent).toEqual([]);
    off.limits.setAuto(true, "Làm tiếp.");
    await off.settle();
    expect(off.said).toEqual(["Làm tiếp."]);
  });

  it("is over with a message of the user, stays when that one is refused, and never goes out next to it", async () => {
    const t = setup();
    t.limits.start();
    t.out(T0 + HOUR);
    t.over("a");
    await expect(t.limits.during("a", () => Promise.reject(new Error("no")))).rejects.toThrow("no");
    expect(t.limits.goesOn("a")).toBe(true);
    let done!: () => void;
    const mine = t.limits.during("a", () => new Promise<void>((r) => (done = r)));
    await t.go(T0 + 2 * HOUR);
    expect(t.sent).toEqual([]);
    t.limits.moved("a", 1);
    expect(t.limits.goesOn("a"), "its own turn, told again").toBe(true);
    t.limits.moved("a", 2);
    done();
    await mine;
    expect(t.limits.shown("a")).toBeUndefined();
    expect(t.sent).toEqual([]);
  });

  it("is stopped on its way by Cancel, a deletion, and a message of the user", async () => {
    for (const stop of ["off", "drop", "during"] as const) {
      let open!: () => void;
      const t = setup({ send: () => new Promise((r) => (open = () => r("sent"))) });
      t.limits.start();
      t.out(T0 + HOUR);
      t.over("a");
      await t.go(T0 + HOUR + MARGIN);
      if (stop === "during") void t.limits.during("a", () => new Promise(() => undefined));
      else t.limits[stop]("a");
      open();
      await t.settle();
      expect(t.sent, stop).toEqual([]);
    }
  });

  it("died on its way: it is tried again after a restart", async () => {
    const t = setup({ send: () => new Promise(() => undefined) });
    t.limits.start();
    t.out(T0 + HOUR);
    t.over("a");
    await t.go(T0 + HOUR + MARGIN);
    await t.limits.settle();
    const next = setup({ dir: t.dir, now: T0 + 2 * HOUR });
    next.limits.start();
    await next.settle();
    expect(next.sent).toEqual(["a"]);
  });

  it("says why it could not go on", async () => {
    const t = setup({ send: () => Promise.reject(new Error("the folder is gone")) });
    t.limits.start();
    t.out(T0 + HOUR);
    t.over("a");
    await t.go(T0 + 2 * HOUR);
    expect(t.limits.shown("a")).toMatchObject({ off: "failed", why: "the folder is gone" });
  });
});

describe("several chats of one AI", () => {
  const three = () => {
    const t = setup();
    t.limits.start();
    t.out(T0 + HOUR);
    for (const c of ["a", "b", "c"]) t.over(c), t.jump(t.now() + 1);
    return t;
  };

  it("one goes first, the others when it has an answer", async () => {
    const t = three();
    await t.go(T0 + 2 * HOUR);
    expect(t.sent).toEqual(["a"]);
    t.limits.answered("a");
    await t.settle();
    expect(t.sent).toEqual(["a", "b", "c"]);
  });

  it("the limit is still reached: all of them wait for the new time", async () => {
    const t = three();
    await t.go(T0 + 2 * HOUR);
    t.out(T0 + 6 * HOUR);
    t.over("a", { turn: 2, auto: true });
    for (const c of ["a", "b", "c"]) expect(t.limits.shown(c), c).toEqual({ cli: "claude", resets_at: T0 + 6 * HOUR, at: T0 + 6 * HOUR + MARGIN });
    expect(t.sent).toEqual(["a"]);
  });

  it("the first is closed and never says that its turn ended: the next one goes", async () => {
    const t = three();
    await t.go(T0 + 2 * HOUR);
    t.limits.closed("a");
    await t.settle();
    expect(t.sent).toEqual(["a", "b"]);
  });

  it("the first ends without an answer: the next one goes", async () => {
    const t = three();
    await t.go(T0 + 2 * HOUR);
    t.over("a", { turn: 2, auto: true, quota: false });
    await t.settle();
    expect(t.sent).toEqual(["a", "b"]);
  });
});

describe("again and again at the limit", () => {
  const times = async (worked: boolean) => {
    const t = setup();
    t.limits.start();
    let at = T0;
    t.out((at += HOUR));
    t.over("a");
    for (let n = 1; n <= 10 && t.limits.goesOn("a"); n++) {
      await t.go(at + MARGIN);
      if (worked) t.limits.answered("a");
      t.out((at += HOUR));
      t.over("a", { turn: n + 1, auto: true });
    }
    return t;
  };

  it("stops after some tries", async () => {
    const t = await times(true);
    expect(t.sent).toHaveLength(MAX_TRIES);
    expect(t.limits.shown("a")).toMatchObject({ off: "tries" });
  });

  it("stops sooner when the AI did nothing", async () => {
    expect((await times(false)).sent).toHaveLength(MAX_EMPTY);
  });
});
