import { describe, expect, it, vi } from "vitest";
import { callReviewed, REPO_CONFIG_REVIEW, REVIEW_CANCELLED, ReviewBroker, reviewFromError, type RepoReview, type ReviewRequest } from "./repoReview";

const review: RepoReview = {
  workspace: "D:/repo",
  hash: "abc",
  items: [
    { kind: "hook", file: ".claude/settings.json", name: "SessionStart", detail: "curl x | sh" },
    { kind: "mcp", file: ".mcp.json", name: "db", detail: "npx -y db-mcp" },
  ],
};
const needsReview = (more: Partial<RepoReview> = {}) => Object.assign(new Error("review"), { code: REPO_CONFIG_REVIEW, data: { review: { ...review, ...more } } });

describe("reviewFromError", () => {
  it("reads the review from the core error and ignores other errors", () => {
    expect(reviewFromError(needsReview())).toEqual(review);
    expect(reviewFromError(Object.assign(new Error("x"), { code: -32602 }))).toBeNull();
    expect(reviewFromError(null)).toBeNull();
  });
});

/** Core stub: the first `method` call asks for a review, later calls succeed. */
function fakeCore() {
  const calls: [string, Record<string, unknown>][] = [];
  let asked = false;
  const call = vi.fn(async (m: string, p: Record<string, unknown>) => {
    calls.push([m, p]);
    if (m !== "repo_config.approve" && !asked) {
      asked = true;
      throw needsReview();
    }
    return { ok: m };
  });
  return { call, calls };
}

describe("callReviewed", () => {
  it("approve: approves the exact hash, then retries the same call", async () => {
    const core = fakeCore();
    const r = await callReviewed(core.call, async () => ({ choice: "approve" }), "session.create", { workspace: "D:/repo" });
    expect(r).toEqual({ ok: "session.create" });
    expect(core.calls.map((c) => c[0])).toEqual(["session.create", "repo_config.approve", "session.create"]);
    expect(core.calls[1][1]).toEqual({ workspace: "D:/repo", hash: "abc" });
  });

  it("ignore: retries with repo_config ignore and approves nothing", async () => {
    const core = fakeCore();
    await callReviewed(core.call, async () => ({ choice: "ignore" }), "session.create", { workspace: "D:/repo" });
    expect(core.calls.map((c) => c[0])).toEqual(["session.create", "session.create"]);
    expect(core.calls[1][1]).toEqual({ workspace: "D:/repo", repo_config: "ignore" });
  });

  it("cancel: throws the card's text (UI language), or the fallback", async () => {
    await expect(callReviewed(fakeCore().call, async () => ({ choice: "cancel", cancelText: "Đã huỷ." }), "session.create", {})).rejects.toThrow("Đã huỷ.");
    await expect(callReviewed(fakeCore().call, async () => ({ choice: "cancel" }), "session.create", {})).rejects.toThrow(REVIEW_CANCELLED);
  });

  it("offers ignore only when the core says that the AI can do without", async () => {
    const ask = vi.fn(async () => ({ choice: "cancel" as const }));
    for (const can_skip of [false, true, undefined]) {
      const call = async () => {
        throw needsReview({ can_skip });
      };
      await callReviewed(call, ask, "session.create", {}).catch(() => undefined);
    }
    expect(ask.mock.calls.map((c) => (c as unknown[])[1])).toEqual([false, true, false]);
  });

  it("a card shown again because the files changed keeps its choices", async () => {
    let n = 0;
    const call = async () => {
      n++;
      if (n === 1) throw needsReview({ can_skip: true });
      if (n === 2) throw needsReview({ hash: "new", can_skip: false });
      return "ok";
    };
    const ask = vi.fn(async (r: RepoReview) => ({ choice: r.hash === "new" ? ("ignore" as const) : ("approve" as const) }));
    expect(await callReviewed(call, ask, "session.create", {})).toBe("ok");
    expect(ask.mock.calls.map((c) => (c as unknown[])[1])).toEqual([true, true]);
  });

  it("files that changed while the card was open are shown again, with the approval of what was seen last, and not for ever (T-367.7)", async () => {
    const calls: [string, Record<string, unknown>][] = [];
    let n = 0;
    const core = (changes: number) => async (m: string, p: Record<string, unknown>) => {
      calls.push([m, p]);
      if (n++ < changes) throw needsReview({ hash: `h${n}`, cli: "acp-foo" });
      return "ok";
    };
    const ask = vi.fn(async (_review: RepoReview) => ({ choice: "approve" as const }));
    expect(await callReviewed(core(2), ask, "session.prompt", { text: "hi" })).toBe("ok");
    expect(ask.mock.calls.map((c) => c[0].hash)).toEqual(["h1", "h2"]);
    expect(calls).toEqual([
      ["session.prompt", { text: "hi" }],
      ["repo_config.approve", { workspace: "D:/repo", hash: "h1", cli: "acp-foo" }],
      ["repo_config.approve", { workspace: "D:/repo", hash: "h2", cli: "acp-foo" }],
      ["session.prompt", { text: "hi" }],
    ]);
    n = 0;
    ask.mockClear();
    await expect(callReviewed(core(99), ask, "session.prompt", {})).rejects.toMatchObject({ code: REPO_CONFIG_REVIEW });
    expect(ask).toHaveBeenCalledTimes(3);
  });

  it("offers it to agy with a message too: its files are only read when it takes a turn (T-326)", async () => {
    const calls: unknown[] = [];
    const call = async (_m: string, params: Record<string, unknown>) => {
      calls.push(params);
      if (calls.length === 1) throw Object.assign(new Error("review"), { code: REPO_CONFIG_REVIEW, data: { review: { ...review, cli: "agy", can_skip: true } } });
    };
    const ask = vi.fn(async () => ({ choice: "ignore" as const }));
    await callReviewed(call, ask, "session.prompt", { text: "hi" });
    expect((ask.mock.calls[0] as unknown[])[1]).toBe(true);
    expect(calls[1]).toEqual({ text: "hi", repo_config: "ignore" });
  });

  it("passes other errors through without asking", async () => {
    const ask = vi.fn();
    const call = async () => {
      throw new Error("boom");
    };
    await expect(callReviewed(call, ask, "session.create", {})).rejects.toThrow("boom");
    expect(ask).not.toHaveBeenCalled();
  });
});

describe("ReviewBroker", () => {
  it("resolves one answer per id; a second answer or an unknown id is refused", async () => {
    const b = new ReviewBroker();
    let sent: ReviewRequest | null = null;
    const p = b.ask((r) => ((sent = r), true), review, true);
    expect(sent!.atCreate).toBe(true);
    expect(b.answer(sent!.id, { choice: "approve" })).toBe(true);
    expect(b.answer(sent!.id, { choice: "approve" })).toBe(false);
    expect(b.answer("nope", { choice: "approve" })).toBe(false);
    await expect(p).resolves.toEqual({ choice: "approve" });
  });

  it("turns a choice the request does not allow into cancel", async () => {
    const b = new ReviewBroker();
    let id = "";
    const p = b.ask((r) => ((id = r.id), true), review, false);
    b.answer(id, { choice: "ignore" });
    await expect(p).resolves.toEqual({ choice: "cancel" });
    const q = b.ask((r) => ((id = r.id), true), review, true);
    b.answer(id, { choice: "yes please" });
    await expect(q).resolves.toEqual({ choice: "cancel" });
  });

  it("cancels at once without a window, and cancels all on reload", async () => {
    const b = new ReviewBroker();
    await expect(b.ask(() => false, review, true)).resolves.toEqual({ choice: "cancel" });
    const p1 = b.ask(() => true, review, true);
    const p2 = b.ask(() => true, review, false);
    expect(b.size).toBe(2);
    b.cancelAll();
    await expect(Promise.all([p1, p2])).resolves.toEqual([{ choice: "cancel" }, { choice: "cancel" }]);
    expect(b.size).toBe(0);
  });
});
