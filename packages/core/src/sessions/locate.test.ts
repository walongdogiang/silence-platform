// Which message a client means, when it shows some the core never got (T-405).
import { describe, expect, it } from "vitest";
import type { TranscriptMessage } from "../metrics/metrics.js";
import type { ChatRecord } from "../store/chatLog.js";
import { askedCut, locate, screenCut, type Shown } from "./locate.js";

const user = (text: string, turn: number, more = {}) => ({ type: "user", turn, text, ...more }) as unknown as ChatRecord;
const records = (...texts: string[]) => texts.map((t, i) => user(t, i + 1));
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
    expect(keep(records("a", "c", "d"), screen({ turns: 2 }, "c", "d"), 2)).toBe(2);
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

describe("screenCut", () => {
  const said = (text: string, uuid: string) => [{ type: "user", uuid, message: { content: [{ type: "text", text }] } }, { type: "assistant", uuid: `${uuid}-a`, message: {} }] as unknown as TranscriptMessage[];

  it("finds the prompt among those Claude has, the core's own messages apart", () => {
    const own = [...said("a\n\ncontext", "1"), ...said("[5ilence verify] fix it", "2"), ...said("c", "3")];
    expect(screenCut(own, { shown: screen("a", "x", "c"), pick: 2 })).toEqual({ userUuid: "3", beforeUuid: "2-a" });
    expect(screenCut(own, { shown: screen("a", "x", "c"), pick: 0 })).toEqual({ userUuid: "1" });
    expect(screenCut(own, { shown: screen("a", "c", "x"), pick: 2 })).toEqual({ userUuid: "", beforeUuid: "3-a", end: true });
    expect(screenCut(own, { shown: screen("b"), pick: 0 })).toBeNull();
  });
});
