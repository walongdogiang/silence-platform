import { describe, expect, it } from "vitest";
import { restoreBackground, restorePlan, restoreWaiting, type LiveMark, type RestoreView } from "./pendingRestore";

const perm = (sid: string, id: string) => ({ session_id: sid, event: { type: "permission", request_id: id } });
const ask = (sid: string, id: string) => ({ session_id: sid, event: { type: "question", request_id: id } });
const view = (o: Partial<RestoreView> = {}): RestoreView => ({ known: () => true, hasRun: () => false, hasCard: () => false, hasPlan: () => false, ...o });

describe("restoring runs and cards after the page reloaded (T-213)", () => {
  it("no live events: every running chat and its oldest card of each kind come back", () => {
    const snap = { seq: 10, running: [{ session_id: "a", started_at: 5 }], cards: [perm("a", "p1"), ask("a", "q1"), perm("a", "p2"), perm("b", "p3")] };
    expect(restorePlan(snap, [], view())).toEqual({ runs: [{ session_id: "a", started_at: 5 }], cards: [perm("a", "p1"), ask("a", "q1"), perm("b", "p3")], plans: [], modes: [] });
  });

  it("events the answer already counts change nothing: a turn that ended and started again comes back", () => {
    const snap = { seq: 10, running: [{ session_id: "a", started_at: 9 }], cards: [perm("a", "p2")] };
    const live: LiveMark[] = [
      { seq: 7, session_id: "a", type: "done" },
      { seq: 8, session_id: "a", type: "permission_expired", request_id: "p1" },
    ];
    expect(restorePlan(snap, live, view())).toEqual({ runs: [{ session_id: "a", started_at: 9 }], cards: [perm("a", "p2")], plans: [], modes: [] });
  });

  it("a newer end of turn drops that chat's run and cards; a newer closed card drops that card only", () => {
    const snap = { seq: 10, running: [{ session_id: "a", started_at: 1 }, { session_id: "b", started_at: 2 }], cards: [perm("a", "p1"), perm("b", "p2"), ask("b", "q1")] };
    const live: LiveMark[] = [
      { seq: 11, session_id: "a", type: "done" },
      { seq: 12, session_id: "b", type: "permission_expired", request_id: "p2" },
    ];
    expect(restorePlan(snap, live, view())).toEqual({ runs: [{ session_id: "b", started_at: 2 }], cards: [ask("b", "q1")], plans: [], modes: [] });
  });

  it("a card or run already shown is kept; chats Studio does not have are skipped", () => {
    const snap = { seq: 3, running: [{ session_id: "a", started_at: 1 }, { session_id: "x", started_at: 1 }], cards: [perm("a", "p1"), ask("a", "q1"), perm("x", "p9")] };
    const v = view({ known: (s) => s !== "x", hasRun: (s) => s === "a", hasCard: (s, k) => s === "a" && k === "permission" });
    expect(restorePlan(snap, [], v)).toEqual({ runs: [], cards: [ask("a", "q1")], plans: [], modes: [] });
  });

  it("a newer error ends the run but keeps the chat's cards (the core's turn goes on until done)", () => {
    const snap = { seq: 10, running: [{ session_id: "a", started_at: 1 }], cards: [perm("a", "p1")] };
    const live: LiveMark[] = [{ seq: Infinity, session_id: "a", type: "error" }];
    expect(restorePlan(snap, live, view())).toEqual({ runs: [], cards: [perm("a", "p1")], plans: [], modes: [] });
  });

  it("after an answer (no runs), only cards come back", () => {
    const snap = { seq: 10, running: [{ session_id: "a", started_at: 1 }], cards: [perm("a", "p2")] };
    expect(restorePlan(snap, [], view(), false)).toEqual({ runs: [], cards: [perm("a", "p2")], plans: [], modes: [] });
  });
});

describe("restoring background tasks after the page reloaded (T-351.5)", () => {
  it("the answer's, but not over something newer; none from an older core", () => {
    const b = (n: number) => ({ running: [], finished: n, failed: 0, stopped: 0 });
    const snap = { seq: 10, background: [{ session_id: "a", background: b(1) }, { session_id: "b", background: b(2) }] };
    const live: LiveMark[] = [{ seq: 9, session_id: "a", type: "background" }, { seq: 11, session_id: "b", type: "background" }];
    expect(restoreBackground(snap, live)).toEqual([snap.background[0]]);
    expect(restoreBackground({ seq: 1 }, [])).toEqual([]);
  });
});

describe("restoring plan cards after the page reloaded (T-214)", () => {
  const plan = (sid: string) => ({ session_id: sid, markdown: `plan of ${sid}` });
  const snap = { seq: 10, running: [], cards: [], plans: [plan("a"), plan("b"), plan("x")] };
  const known = (s: string) => s !== "x";

  it("every known chat's plan comes back, only when the page has just loaded", () => {
    expect(restorePlan(snap, [], view({ known })).plans).toEqual([plan("a"), plan("b")]);
    expect(restorePlan(snap, [], view({ known }), false).plans).toEqual([]);
  });

  it("skips a chat that already shows a plan, or that started a turn from this page", () => {
    expect(restorePlan(snap, [], view({ known, hasPlan: (s) => s === "a", hasRun: (s) => s === "b" })).plans).toEqual([]);
  });

  it("a newer plan or turn from the phone wins; an older one and a newer end of turn do not", () => {
    const live: LiveMark[] = [
      { seq: 11, session_id: "a", type: "user_prompt" },
      { seq: 9, session_id: "b", type: "plan" },
      { seq: 12, session_id: "b", type: "done" },
    ];
    expect(restorePlan(snap, live, view({ known })).plans).toEqual([plan("b")]);
    expect(restorePlan(snap, [{ seq: 11, session_id: "a", type: "plan" }], view({ known })).plans).toEqual([plan("b")]);
  });

  it("an older core sends no plans", () => {
    expect(restorePlan({ seq: 1, running: [], cards: [] }, [], view()).plans).toEqual([]);
  });
});

describe("restoring the mode selector after the page reloaded (T-216)", () => {
  const mode = (sid: string, m: "plan" | "ask") => ({ session_id: sid, mode: m });
  const snap = { seq: 10, running: [], cards: [], modes: [mode("a", "plan"), mode("b", "ask"), mode("x", "plan")] };
  const known = (s: string) => s !== "x";

  it("every known chat's mode comes back, only when the page has just loaded", () => {
    expect(restorePlan(snap, [], view({ known })).modes).toEqual([mode("a", "plan"), mode("b", "ask")]);
    expect(restorePlan(snap, [], view({ known }), false).modes).toEqual([]);
  });

  it("a newer mode change wins over the answer; an older one does not", () => {
    const live: LiveMark[] = [
      { seq: 11, session_id: "a", type: "mode_changed" },
      { seq: 9, session_id: "b", type: "mode_changed" },
    ];
    expect(restorePlan(snap, live, view({ known })).modes).toEqual([mode("b", "ask")]);
  });
});

describe("restoreWaiting (T-327.6)", () => {
  it("takes the core's answer, but what came while it was out for the chats that sent it", () => {
    const m = (id: string) => [{ id, text: id, at: 1 }];
    const live = [{ seq: 4, session_id: "a", type: "waiting" }, { seq: 9, session_id: "b", type: "waiting" }, { seq: 9, session_id: "c", type: "done" }];
    expect(restoreWaiting({ seq: 5, waiting: [{ session_id: "a", messages: m("a1") }, { session_id: "b", messages: m("b1") }] }, live, { a: m("old"), b: m("b2"), gone: m("x") })).toEqual({ a: m("a1"), b: m("b2") });
    expect(restoreWaiting({ seq: 5 }, [], { a: m("old") })).toEqual({});
  });
});
