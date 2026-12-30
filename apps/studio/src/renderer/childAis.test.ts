import { describe, expect, it } from "vitest";
import { childWork, type ChildWork } from "./childAis";

const start = () => {
  let work: ChildWork = { lines: [], cut: false, state: { how: "running" } };
  const w = childWork((fn) => (work = fn(work)));
  const text = () => work.lines.map((l) => (l.kind === "token" ? l.text : l.kind)).join("");
  return { w, text, work: () => work };
};
const say = (text: string) => ({ type: "token" as const, text });

describe("what a child AI did, for a page that opens it late (T-372.7)", () => {
  it("what came while the answer was out is told once, and in its place", () => {
    const { w, text } = start();
    w.event(4, say("b")); // the answer has it already
    w.event(6, say("c"));
    expect(text()).toBe("");
    w.loaded({ child: {}, events: [say("a"), say("b")], seq: 5 });
    expect(text()).toBe("abc");
    w.event(5, say("x"));
    w.event(7, say("d"));
    expect(text()).toBe("abcd");
  });

  it("says how it ended, once; one that was over before it was opened has no more to show", () => {
    const { w, work } = start();
    w.loaded({ child: {}, events: [], cut: true, seq: 1 });
    w.over({ how: "failed", why: "no network" });
    w.over({ how: "gone" });
    expect(work()).toMatchObject({ cut: true, state: { how: "failed", why: "no network" } });
    const late = start();
    late.w.loaded({ child: null, events: [], seq: 1 });
    expect(late.work().state).toEqual({ how: "gone" });
  });
});
