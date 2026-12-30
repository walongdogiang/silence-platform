// Which message a client means, when it shows some the core never got (T-405).
import { describe, expect, it } from "vitest";
import type { TranscriptMessage } from "../metrics/metrics.js";
import type { ChatRecord } from "../store/chatLog.js";
import { askedCut, locate, type Shown, transcriptCut } from "./locate.js";

const user = (text: string, turn: number, more = {}) => ({ type: "user", turn, text, ...more }) as unknown as ChatRecord;
const end = (turn: number, stop = "completed") => ({ type: "turn_end", turn, stop }) as unknown as ChatRecord;
const records = (...texts: string[]) => texts.flatMap((t, i) => [user(t, i + 1), end(i + 1)]);
const screen = (...xs: Array<string | Shown>): Shown[] => xs.map((x) => (typeof x === "string" ? { text: x } : x));
const lost = (text: string): Shown => ({ text, unsent: true });
const keep = (own: ChatRecord[], shown: Shown[], pick: number) => {
  try {
    const r = askedCut(own, { shown, pick, keep_user_turns: pick });
    return r.end ? "end" : r.keep;
  } catch (e) {
    return (e as Error).message.slice(0, 17);
  }
};
const REFUSED = "message not found";

it("random chats of few different messages: never another place than the one meant", () => {
  let seed = 405;
  const rnd = (n: number) => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) >> 8) % n;
  const said = { right: 0, refused: 0 };
  for (const flags of [false, true]) {
    for (let q = 0; q < 10_000; q++) {
      // The first ones summed up, by a number that may be too high.
      const texts = Array.from({ length: 2 + rnd(7) }, () => ({ text: `m${rnd(5)}`, unsent: rnd(4) === 0 }));
      const summed = rnd(4);
      const own = [...Array.from({ length: summed }, () => "s"), ...texts.filter((x) => !x.unsent).map((x) => x.text)];
      const pick = rnd(texts.length);
      const at = locate({ shown: [{ turns: summed + rnd(3) }, ...texts.map((x) => ({ ...x, unsent: flags && x.unsent }))], pick: pick + 1 }, own.length, (x, j) => own[j] === x.text, (x) => Boolean(x.unsent));
      if (at !== null) expect(at).toBe(summed + texts.slice(0, pick).filter((x) => !x.unsent).length);
    }
    for (let q = 0; q < 30_000; q++) {
      const words = 1 + rnd(4);
      const all = Array.from({ length: 1 + rnd(8) }, () => ({ t: `m${rnd(words)}`, real: rnd(4) > 0 }));
      const own = all.filter((x) => x.real).map((x) => x.t);
      const pick = rnd(all.length);
      const at = locate({ shown: all.map((x) => ({ text: x.t, unsent: flags && !x.real })), pick }, own.length, (x, j) => own[j] === x.text, (x) => Boolean(x.unsent));
      if (at === null) said.refused++;
      else {
        expect(at).toBe(all.slice(0, pick).filter((x) => x.real).length);
        said.right++;
      }
      if (flags) expect(at).not.toBeNull();
    }
  }
  expect(said.right).toBeGreaterThan(said.refused * 5);
});

describe("askedCut", () => {
  it("a client that only counts is taken at its word", () => {
    expect(askedCut(records("a", "b"), { keep_user_turns: 1, text: "b" })).toEqual({ keep: 1, text: "b" });
    expect(() => askedCut([], {})).toThrow("keep_user_turns");
  });

  it("skips a message the core never got, and refuses when either of two alike may be meant", () => {
    expect(keep(records("a", "b", "c"), screen("a", "x", "b", "c"), 2)).toBe(1);
    expect(keep(records("a", "go", "go"), screen("a", "go", "go", "go"), 2)).toBe(REFUSED);
    expect(keep(records("a", "go", "go"), screen("a", lost("go"), "go", "go"), 2)).toBe(1);
    // The one never sent itself, after one alike that was: that one stays.
    expect(keep(records("go", "x"), screen("go", lost("go"), "x"), 1)).toBe(1);
    expect(keep(records("go", "x"), screen("go", "go", "x"), 1)).toBe(REFUSED);
  });

  it("nothing of the core goes; a wrong mark; other messages", () => {
    expect(keep(records("a"), screen("a", lost("x")), 1)).toBe("end");
    expect(keep(records("a", "b"), screen("a", lost("b")), 1)).toBe(1);
    expect(keep(records("a", "b"), screen("a", "x"), 1)).toBe(REFUSED);
    expect(keep(records("a", "b"), screen("a"), 0)).toBe(REFUSED);
  });

  it("messages from outside 5ilence stand before those of the core", () => {
    const shown = screen({ text: "go", outside: true }, "go", "b");
    expect([0, 1, 2].map((i) => keep(records("go", "b"), shown, i))).toEqual([0, 0, 1]);
  });

  it("a summary stands for its messages, or for fewer when turn numbers skip", () => {
    expect(keep(records("a", "b", "c", "d"), screen({ turns: 2 }, "c", "d"), 2)).toBe(3);
    // Turn 1 was cut before: the summary of turns 1 and 2 stands for one message.
    const skipped = (...texts: string[]) => [...texts.flatMap((t, i) => [user(t, i + 2), end(i + 2)]), { type: "summary", from_turn: 1, to_turn: 2, text: "S" } as unknown as ChatRecord];
    expect([1, 2].map((pick) => keep(skipped("a", "c", "d"), screen({ turns: 2 }, "c", "d"), pick))).toEqual([1, 2]);
    expect(keep(skipped("a", "c"), screen({ turns: 2 }, "c"), 1)).toBe(1);
    // Without that record it cannot be told.
    expect(keep(records("a", "c", "d"), screen({ turns: 2 }, "c", "d"), 1)).toBe(REFUSED);
    expect(keep(records("a", "go", "go", "x"), screen({ turns: 1 }, "go", "go", "x"), 2)).toBe(2);
  });

  it("masked, with images, with the phone's note of old; one that only begins alike is another", () => {
    expect(keep([user("key [REDACTED]", 1), user("b", 2)], screen("key sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789", "b"), 1)).toBe(1);
    expect(keep([user("", 1, { images: 2, image_from: 1 }), user("b", 2)], screen("[Image #1]", "b"), 1)).toBe(1);
    expect(keep([user("", 1, { images: 2 }), user("b", 2)], screen("", "b"), 1)).toBe(1);
    expect(keep([user("look", 1, { images: 2 }), user("b", 2)], screen("look\n\n(+2 image(s) sent from the phone)", "b"), 1)).toBe(1);
    expect(keep(records("go on"), screen("go", "go on"), 1)).toBe(0);
  });

  it("refuses what is no list, or picks no message of it", () => {
    for (const p of [{ shown: "a", pick: 0 }, { shown: [{}], pick: 0 }, { shown: [{ text: "a" }], pick: 1 }, { shown: [{ turns: 1 }], pick: 0 }, { shown: [{ text: "a" }] }]) expect(() => askedCut(records("a"), p)).toThrow("shown must be");
  });
});

describe("transcriptCut", () => {
  /** Claude's transcript, one prompt and its answer each; the uuid is the place. */
  const transcript = (...texts: string[]) =>
    texts.flatMap((text, i) => [{ type: "user", uuid: `${i}`, message: { content: [{ type: "text", text }] } }, { type: "assistant", uuid: `${i}-a`, message: {} }]) as unknown as TranscriptMessage[];
  const before = (texts: string[], own: ChatRecord[], shown: Shown[], pick: number) => {
    const asked = askedCut(own, { shown, pick });
    if (!asked.cli) return "nothing";
    try {
      return transcriptCut(transcript(...texts), asked.known!).beforeUuid ?? "anew";
    } catch (e) {
      return (e as Error).message.slice(0, 29);
    }
  };

  it("with Claude's own notes, the core's, and prompts typed elsewhere among the messages", () => {
    const texts = ["one\n\ncontext", "two", "[Request interrupted by user]", "[5ilence verify] fix it", "typed in a terminal", "three", "four"];
    const own = records("one", "two", "three", "four");
    const shown = screen("one", "two", "lost", "three", "four");
    expect([0, 1, 3, 4].map((pick) => before(texts, own, shown, pick))).toEqual(["anew", "0-a", "4-a", "5-a"]);
  });

  it("what the last rewind cut is still at its end", () => {
    expect(before(["go", "on", "go", "go"], records("go", "on", "go"), screen("go", "on", "go"), 2)).toBe("1-a");
  });

  it("messages the core has no record of, with a time on them or not", () => {
    const old = (text: string, outside: boolean): Shown => ({ text, ...(outside ? { outside: true } : {}) });
    for (const outside of [true, false]) {
      const shown = [old("a", outside), old("b", outside), { text: "c" }];
      expect([1, 2].map((pick) => before(["a", "b", "c"], records("c"), shown, pick))).toEqual(["0-a", "1-a"]);
      expect(before(["a", "b"], [], shown.slice(0, 2), 1)).toBe("0-a");
      // Not to be found: the core cannot tell Claude of the ones that stay.
      expect(before(["x", "y"], records("c"), shown, 2)).toBe("message not found in the chat");
    }
  });

  it("a lost message no one marked stands above the first one Claude has: that one is its first, so it starts anew", () => {
    expect(before(["one", "two"], records("one", "two"), screen("lost", "one", "two"), 1)).toBe("anew");
    expect(before(["one", "two"], records("one", "two"), screen("lost", "one", "two"), 2)).toBe("0-a");
  });

  it("one of ours that no AI got does not hide that Claude loses an older one", () => {
    const shown = [{ text: "a", outside: true }, { text: "b", outside: true }, { text: "c" }];
    const own = [user("c", 1, { undelivered: true })];
    expect([1, 2].map((pick) => before(["a", "b"], own, shown, pick))).toEqual(["0-a", "nothing"]);
  });

  it("random chats of every kind of message: Claude keeps those before the one picked, or starts anew, or it is refused", () => {
    let seed = 677;
    const rnd = (n: number) => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) >> 8) % n;
    const said = { cut: 0, anew: 0, refused: 0, nothing: 0 };
    for (let q = 0; q < 20_000; q++) {
      const word = () => `m${rnd(2 + (q % 7))}`;
      const flags = rnd(2) > 0;
      const all: Array<{ text: string; kind: "outside" | "sent" | "undelivered" | "stopped" | "lost" }> = [];
      for (let n = rnd(3); n > 0; n--) all.push({ text: word(), kind: "outside" });
      for (let n = 1 + rnd(6); n > 0; n--) all.push({ text: word(), kind: (["sent", "sent", "sent", "sent", "undelivered", "stopped", "lost"] as const)[rnd(7)]! });
      const shown = all.map((x): Shown => ({ text: x.text, ...(flags && x.kind === "lost" ? { unsent: true } : {}), ...(x.kind === "outside" ? { outside: true } : {}) }));
      const noted = all.map(() => rnd(5) === 0);
      /** Claude's prompts, each with the place on the screen; its own notes stand after some, and a cut end that is still there. */
      const claude = all.flatMap((x, at) => (x.kind === "outside" || x.kind === "sent" ? [{ text: x.text, at }, ...(noted[at] ? [{ text: "[Request interrupted by user]", at }] : [])] : []));
      const own = all.flatMap((x, i) => (x.kind === "outside" || x.kind === "lost" ? [] : [user(x.text, i + 1, x.kind === "undelivered" ? { undelivered: true } : {}), end(i + 1, x.kind === "stopped" || noted[i] ? "interrupted" : "completed")]));
      const cutBefore = rnd(4) === 0 ? [{ text: word(), at: Infinity }] : [];
      const pick = rnd(all.length);
      let got: string;
      try {
        got = before([...claude, ...cutBefore].map((x) => x.text), own, shown, pick);
      } catch {
        got = "message not found";
      }
      const what = JSON.stringify({ all, claude, cutBefore, pick });
      if (got === "nothing") {
        expect(claude.some((x) => x.at >= pick), what).toBe(false);
        said.nothing++;
      } else if (got.startsWith("message")) said.refused++;
      else if (got === "anew") {
        // It is told what the core has: nothing of outside may be lost by that.
        expect(all.slice(0, pick).some((x) => x.kind === "outside"), what).toBe(false);
        said.anew++;
      } else {
        const last = Number(got.split("-")[0]);
        expect([...claude, ...cutBefore].map((x, i) => (i <= last ? "stays" : x.at >= pick ? "goes" : x.text.startsWith("[") ? "goes" : "lost")).includes("lost"), what).toBe(false);
        expect([...claude, ...cutBefore].slice(0, last + 1).some((x) => x.at >= pick), what).toBe(false);
        said.cut++;
      }
    }
    expect(said.cut).toBeGreaterThan(5000);
  });

  it("not certain: Claude starts anew, and is told what stays", () => {
    expect(before(["go", "go"], records("one", "go", "two"), screen("one", "go", "two"), 1)).toBe("anew");
    expect(before([], records("one", "two"), screen("one", "two"), 1)).toBe("anew");
    // Stopped before it went out: Claude never had it.
    expect(before(["one", "three"], records("one", "two", "three"), screen("one", "two", "three"), 1)).toBe("anew");
    expect(before(["one", "three"], records("one", "two", "three"), screen("one", "two", "three"), 2)).toBe("0-a");
  });
});
