import { describe, expect, it } from "vitest";
import { restorePlan, type LiveMark, type RestoreView } from "./pendingRestore";

const perm = (sid: string, id: string) => ({ session_id: sid, event: { type: "permission", request_id: id } });
const ask = (sid: string, id: string) => ({ session_id: sid, event: { type: "question", request_id: id } });
const view = (o: Partial<RestoreView> = {}): RestoreView => ({ known: () => true, hasRun: () => false, hasCard: () => false, ...o });

describe("restoring runs and cards after the page reloaded (T-213)", () => {
  it("no live events: every running chat and its oldest card of each kind come back", () => {
    const snap = { seq: 10, running: [{ session_id: "a", started_at: 5 }], cards: [perm("a", "p1"), ask("a", "q1"), perm("a", "p2"), perm("b", "p3")] };
    expect(restorePlan(snap, [], view())).toEqual({ runs: [{ session_id: "a", started_at: 5 }], cards: [perm("a", "p1"), ask("a", "q1"), perm("b", "p3")] });
  });

  it("events the answer already counts change nothing: a turn that ended and started again comes back", () => {
    const snap = { seq: 10, running: [{ session_id: "a", started_at: 9 }], cards: [perm("a", "p2")] };
    const live: LiveMark[] = [
      { seq: 7, session_id: "a", type: "done" },
      { seq: 8, session_id: "a", type: "permission_expired", request_id: "p1" },
    ];
    expect(restorePlan(snap, live, view())).toEqual({ runs: [{ session_id: "a", started_at: 9 }], cards: [perm("a", "p2")] });
  });

  it("a newer end of turn drops that chat's run and cards; a newer closed card drops that card only", () => {
    const snap = { seq: 10, running: [{ session_id: "a", started_at: 1 }, { session_id: "b", started_at: 2 }], cards: [perm("a", "p1"), perm("b", "p2"), ask("b", "q1")] };
    const live: LiveMark[] = [
      { seq: 11, session_id: "a", type: "done" },
      { seq: 12, session_id: "b", type: "permission_expired", request_id: "p2" },
    ];
    expect(restorePlan(snap, live, view())).toEqual({ runs: [{ session_id: "b", started_at: 2 }], cards: [ask("b", "q1")] });
  });

  it("a card or run already shown is kept; chats Studio does not have are skipped", () => {
    const snap = { seq: 3, running: [{ session_id: "a", started_at: 1 }, { session_id: "x", started_at: 1 }], cards: [perm("a", "p1"), ask("a", "q1"), perm("x", "p9")] };
    const v = view({ known: (s) => s !== "x", hasRun: (s) => s === "a", hasCard: (s, k) => s === "a" && k === "permission" });
    expect(restorePlan(snap, [], v)).toEqual({ runs: [], cards: [ask("a", "q1")] });
  });

  it("a newer error ends the run but keeps the chat's cards (the core's turn goes on until done)", () => {
    const snap = { seq: 10, running: [{ session_id: "a", started_at: 1 }], cards: [perm("a", "p1")] };
    const live: LiveMark[] = [{ seq: Infinity, session_id: "a", type: "error" }];
    expect(restorePlan(snap, live, view())).toEqual({ runs: [], cards: [perm("a", "p1")] });
  });

  it("after an answer (no runs), only cards come back", () => {
    const snap = { seq: 10, running: [{ session_id: "a", started_at: 1 }], cards: [perm("a", "p2")] };
    expect(restorePlan(snap, [], view(), false)).toEqual({ runs: [], cards: [perm("a", "p2")] });
  });
});
