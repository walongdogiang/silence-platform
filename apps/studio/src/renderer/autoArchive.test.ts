import { describe, expect, it } from "vitest";
import { autoArchiver, autoArchiveStep, RETRY_MS, type AutoArchiveView } from "./autoArchive";
import type { PrInfo } from "./types";

type Row = AutoArchiveView["threads"][number];
const url = (n: number) => `https://github.com/acme/app/pull/${n}`;
const pr = (n: number, state: PrInfo["state"]): PrInfo => ({
  url: url(n), repo: "acme/app", number: n, title: "", state, draft: false, conflict: false, checks: "none", additions: 0, deletions: 0, sessions: ["s-a"], linked_at: n,
});
const chat = (over: Partial<Row> = {}): Row => ({ id: "a", sessionId: "s-a", autoArchive: { done: [] }, ...over });
const step = (t: Row, prs: PrInfo[], held = false) => {
  const r = autoArchiveStep({ threads: [t], prs: prs.length ? { a: prs } : {}, held: () => held });
  return { archive: r.archive.map((x) => x.id), done: r.done.a };
};

describe("autoArchiveStep (T-351.4)", () => {
  it("only with the switch on, and only once a PR is merged or closed", () => {
    expect(step(chat(), [pr(1, "merged")])).toEqual({ archive: ["a"], done: undefined });
    expect(step(chat(), [pr(1, "closed")]).archive).toEqual(["a"]);
    expect(step(chat(), [pr(1, "open")]).archive).toEqual([]);
    expect(step(chat(), []).archive).toEqual([]);
    expect(step(chat({ autoArchive: undefined }), [pr(1, "merged")])).toEqual({ archive: [], done: undefined });
  });

  it("waits for every PR of the chat", () => {
    expect(step(chat(), [pr(1, "merged"), pr(2, "open")]).archive).toEqual([]);
    expect(step(chat(), [pr(1, "merged"), pr(2, "closed")]).archive).toEqual(["a"]);
  });

  it("waits while the chat runs or waits for the user, and forgets nothing meanwhile", () => {
    expect(step(chat(), [pr(1, "merged")], true)).toEqual({ archive: [], done: undefined });
  });

  it("a pinned chat stays, also after it is unpinned", () => {
    const r = step(chat({ pinned: true }), [pr(1, "merged")], true);
    expect(r).toEqual({ archive: [], done: [url(1)] });
    expect(step(chat({ autoArchive: { done: r.done! } }), [pr(1, "merged")]).archive).toEqual([]);
  });

  it("opened again, it stays: the old PR does not count, a new one does", () => {
    const r = step(chat({ archived: true }), [pr(1, "merged")]);
    expect(r).toEqual({ archive: [], done: [url(1)] });
    const back = chat({ autoArchive: { done: r.done! } });
    expect(step(back, [pr(1, "merged")])).toEqual({ archive: [], done: undefined });
    expect(step(back, [pr(1, "merged"), pr(2, "open")])).toEqual({ archive: [], done: undefined });
    expect(step(back, [pr(1, "merged"), pr(2, "merged")]).archive).toEqual(["a"]);
  });

  it("a closed PR that was opened again counts again", () => {
    expect(step(chat({ autoArchive: { done: [url(1), url(2)] } }), [pr(1, "open"), pr(2, "merged")]).done).toEqual([url(2)]);
  });
});

/** Studio's side in small: `threads` as App keeps them, a core that answers when told to. */
function setup(threads: Row[], answer: (sid: string, archived: boolean) => Promise<{ busy?: boolean }>) {
  const s = { threads, held: new Set<string>(), prs: Object.fromEntries(threads.map((t) => [t.id, [pr(1, "merged")]])) as Record<string, PrInfo[]>, now: 0 };
  const asked: string[] = [];
  const again: number[] = [];
  const errors: unknown[] = [];
  const patch = (id: string, over: Partial<Row>) => void (s.threads = s.threads.map((t) => (t.id === id ? { ...t, ...over } : t)));
  const archiver = autoArchiver({
    view: () => ({ threads: s.threads, prs: s.prs, held: (id) => s.held.has(id) }),
    ask: (sid, archived) => {
      asked.push(`${sid} ${archived}`);
      return answer(sid, archived);
    },
    archive: (id) => patch(id, { archived: true }),
    setDone: (id, done) => patch(id, { autoArchive: { done } }),
    again: (ms) => void again.push(ms),
    onError: (e) => void errors.push(e),
    now: () => s.now,
  });
  return { s, asked, again, errors, patch, look: archiver.look, archived: () => s.threads.filter((t) => t.archived).map((t) => t.id) };
}

describe("autoArchiver", () => {
  it("one chat after the other; the PRs it archived for are kept with the chat", async () => {
    const t = setup([chat(), chat({ id: "b", sessionId: "s-b" })], async () => ({}));
    await Promise.all([t.look(), t.look()]);
    expect(t.archived()).toEqual(["a"]);
    await t.look();
    await t.look();
    expect(t.archived()).toEqual(["a", "b"]);
    expect(t.asked).toEqual(["s-a true", "s-b true"]);
    expect(t.s.threads.map((x) => x.autoArchive?.done)).toEqual([[url(1)], [url(1)]]);
    t.patch("a", { archived: false });
    await t.look();
    expect(t.archived()).toEqual(["b"]);
  });

  it("the core says it is not finished: asked again later, and the other chats do not wait for it", async () => {
    let busy = true;
    const t = setup([chat(), chat({ id: "b", sessionId: "s-b" })], async (sid) => (sid === "s-a" && busy ? { busy: true } : {}));
    await t.look();
    expect(t.archived()).toEqual([]);
    expect(t.again).toEqual([RETRY_MS, 0]);
    await t.look();
    expect(t.archived()).toEqual(["b"]);
    await t.look();
    expect(t.asked).toEqual(["s-a true", "s-b true"]);
    busy = false;
    t.s.now = RETRY_MS;
    await t.look();
    expect(t.archived()).toEqual(["b", "a"].sort());
  });

  it("something was sent in it while the core archived it: taken back", async () => {
    let done = (_: object) => {};
    const t = setup([chat()], (_sid, archived) => (archived ? new Promise((r) => (done = r)) : Promise.resolve({})));
    const looking = t.look();
    t.s.held.add("a");
    done({});
    await looking;
    expect(t.archived()).toEqual([]);
    expect(t.asked).toEqual(["s-a true", "s-a false"]);
  });

  it("archived by hand while the core answered: not taken back", async () => {
    let done = (_: object) => {};
    const t = setup([chat()], () => new Promise((r) => (done = r)));
    const looking = t.look();
    t.patch("a", { archived: true });
    done({});
    await looking;
    expect(t.asked).toEqual(["s-a true"]);
    expect(t.archived()).toEqual(["a"]);
  });

  it("a call that failed is told, and tried again later", async () => {
    const t = setup([chat()], async () => Promise.reject(new Error("off")));
    await t.look();
    await t.look();
    expect(t.asked).toHaveLength(1);
    expect(t.errors).toHaveLength(1);
    expect(t.again).toEqual([RETRY_MS, 0]);
    expect(t.archived()).toEqual([]);
  });
});
