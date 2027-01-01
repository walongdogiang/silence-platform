// How much each AI has left (T-415.2): the rules of the table, and asking an AI that does not say it by itself.
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { UsageGroup } from "../backends/types.js";
import { FRESH_MS, groupOf, LimitTable, NOT_READY_MS } from "./limitTable.js";
import { LimitWaits } from "./limitWaits.js";

const T0 = 1_800_000_000_000;
const HOUR = 3600_000;
const dirOf = () => mkdtempSync(path.join(os.tmpdir(), "limit-table-"));
const tick = () => new Promise((r) => setTimeout(r, 2));

function table(dir = dirOf()) {
  const t = { now: T0, told: 0, dir, table: undefined as unknown as LimitTable };
  t.table = new LimitTable(dir, () => t.now);
  t.table.changed = () => void t.told++;
  return t;
}

describe("the table", () => {
  it("keeps the last report, across a restart; a broken file is empty", async () => {
    const t = table();
    t.table.report("codex", { type: "quota", status: "ok", utilization: 0.38, resetsAt: T0 + HOUR });
    t.table.report("claude", { type: "quota", status: "exhausted", resetsAt: T0 + HOUR });
    t.table.notReady("agy");
    const all = { codex: { use: { at: T0, used: 0.38, resets_at: T0 + HOUR } }, claude: { out: { at: T0, resets_at: T0 + HOUR } } };
    expect(t.table.all()).toEqual({ ...all, agy: { not_ready_until: T0 + NOT_READY_MS } });
    expect(t.told).toBe(3);
    await t.table.settle();
    expect(table(t.dir).table.all()).toEqual(all);
    writeFileSync(path.join(t.dir, "limits.json"), '{"codex":{"use":{"at":"x"}},"claude":nu');
    expect(table(t.dir).table.all()).toEqual({});
    writeFileSync(path.join(t.dir, "limits.json"), '{"codex":{"use":{"at":"x"}},"claude":null,"agy":{"out":{"at":5}}}');
    expect(table(t.dir).table.all()).toEqual({ agy: { out: { at: 5 } } });
  });

  it("two reports at once: the file has the last one", async () => {
    const t = table();
    for (const u of [0.1, 0.2, 0.3]) t.table.report("codex", { type: "quota", status: "ok", utilization: u });
    await t.table.settle();
    expect(JSON.parse(readFileSync(path.join(t.dir, "limits.json"), "utf8")).codex.use.used).toBe(0.3);
  });

  it("a turn that ended well clears what was reported before it, not during it", () => {
    const t = table();
    t.table.report("claude", { type: "quota", status: "exhausted", utilization: 1 });
    t.table.worked("claude", T0 - 5);
    expect(t.table.get("claude").out, "another chat ran out while this turn ran").toBeDefined();
    t.table.worked("claude", T0 + 5);
    expect(t.table.all()).toEqual({});
    t.table.report("claude", { type: "quota", status: "ok", utilization: 0.5 });
    t.table.worked("claude", T0 + 5);
    expect(t.table.get("claude").use).toMatchObject({ used: 0.5 });
  });

  it("a report without a number takes the old number away", () => {
    const t = table();
    t.table.report("claude", { type: "quota", status: "ok", utilization: 0.5 });
    t.table.report("claude", { type: "quota", status: "ok" });
    expect(t.table.all()).toEqual({});
  });
});

const group = (used: number, resetsAt?: number, ...models: string[]): UsageGroup => ({ name: "g", models, used, ...(resetsAt ? { resetsAt } : {}) });

it("the group of a model", () => {
  const [a, b] = [group(0, 1, "Gemini Helium", "Gemini Hydrogen"), group(1, 1, "Claude")];
  expect(groupOf([a], undefined)).toBe(a);
  expect(groupOf([a, b], "gemini-hydrogen-high")).toBe(a);
  expect(groupOf([a, b], "gpt")).toBeUndefined();
  expect(groupOf([a, b], undefined)).toBeUndefined();
});

describe("asking an AI", () => {
  function setup(o: { dir?: string } = {}) {
    let now = T0;
    const asked: Array<{ cli: string; answer: (g: UsageGroup[]) => void; fail: () => void }> = [];
    const limits = new LimitWaits({
      dataDir: o.dir ?? dirOf(),
      clock: { now: () => now, after: () => () => {} },
      send: async () => "later",
      tell: () => {},
      usage: (cli) => (cli === "agy" ? new Promise((answer, no) => asked.push({ cli, answer, fail: () => no(new Error("signed out")) })) : undefined),
    });
    const over = (model?: string) => {
      limits.note("agy", { type: "quota", status: "exhausted" }, model);
      limits.ended("a", { quota: true, turn: 1, cli: "agy", bypass: false, pictures: false, auto: false });
    };
    return { limits, asked, over, go: (ms: number) => void (now += ms) };
  }

  it("out without a time: it is asked, and the chat gets its time", async () => {
    const t = setup();
    t.over();
    expect(t.limits.shown("a")).toMatchObject({ off: "unknown" });
    t.asked[0]!.answer([group(1, T0 + HOUR)]);
    await tick();
    expect(t.limits.shown("a")).toMatchObject({ resets_at: T0 + HOUR, at: T0 + HOUR + 90_000 });
    expect(t.limits.table.get("agy")).toEqual({ out: { at: T0, resets_at: T0 + HOUR }, use: { at: T0, used: 1, resets_at: T0 + HOUR } });
  });

  it("also when 5ilence was closed before the answer", async () => {
    const dir = dirOf();
    const first = setup({ dir });
    first.over();
    await first.limits.settle();
    const t = setup({ dir });
    t.limits.start();
    t.asked[0]!.answer([group(1, T0 + HOUR)]);
    await tick();
    expect(t.limits.shown("a")).toMatchObject({ resets_at: T0 + HOUR });
  });

  it("running out asks at once, and again when an answer from before it is on its way", async () => {
    const t = setup();
    t.limits.fresh(["agy", "claude"]);
    t.over();
    expect(t.asked).toHaveLength(1);
    t.asked[0]!.answer([group(0.99, T0 + HOUR)]);
    await tick();
    expect(t.limits.table.get("agy").use, "older than the end of the limit").toBeUndefined();
    t.asked[1]!.answer([group(1, T0 + HOUR)]);
    await tick();
    expect(t.limits.shown("a")).toMatchObject({ resets_at: T0 + HOUR });
  });

  it("a look asks every five minutes, also after a failure; a new account at once", async () => {
    const t = setup();
    t.limits.fresh(["agy"]);
    t.asked[0]!.fail();
    await tick();
    t.limits.fresh(["agy"]);
    expect(t.asked).toHaveLength(1);
    t.limits.account("agy");
    t.limits.fresh(["agy"]);
    expect(t.asked).toHaveLength(2);
    t.go(FRESH_MS);
    t.asked[1]!.answer([group(0.2)]);
    await tick();
    t.limits.fresh(["agy"]);
    expect(t.asked).toHaveLength(3);
  });

  it("the same answer again is no new report", async () => {
    const t = setup();
    t.over();
    t.asked[0]!.answer([group(1, T0 + 90 * HOUR)]);
    await tick();
    t.go(FRESH_MS);
    t.limits.fresh(["agy"]);
    t.asked[1]!.answer([group(1, T0 + 90 * HOUR)]);
    await tick();
    expect(t.limits.table.get("agy")).toMatchObject({ out: { at: T0 }, use: { at: T0 + FRESH_MS } });
  });

  it("the answer of the old account is dropped", async () => {
    const t = setup();
    t.over();
    t.limits.account("agy");
    t.asked[0]!.answer([group(1, T0 + HOUR)]);
    await tick();
    expect(t.limits.table.all()).toEqual({});
    expect(t.limits.shown("a")).toEqual({ cli: "agy", off: "account" });
  });

  it("the limit of another group of models does not lock the AI", async () => {
    const t = setup();
    t.over("gemini-helium");
    const groups = [group(0.1, T0 + HOUR, "Gemini Helium"), group(1, T0 + 90 * HOUR, "Claude")];
    t.asked[0]!.answer(groups);
    await tick();
    expect(t.limits.shown("a")).toMatchObject({ off: "unknown" });
    expect(t.limits.table.get("agy").out).toEqual({ at: T0 });
  });

  it("it has quota again: seen by a later look, not by the one right after", async () => {
    const t = setup();
    t.over();
    t.asked[0]!.answer([group(0.4, T0 + HOUR)]);
    await tick();
    expect(t.limits.table.get("agy").out).toBeDefined();
    t.go(FRESH_MS);
    t.limits.fresh(["agy"]);
    t.asked[1]!.answer([group(0.4, T0 + HOUR)]);
    await tick();
    expect(t.limits.table.get("agy").out).toBeUndefined();
    expect(t.limits.isOut("agy")).toBe(false);
  });
});

describe("another AI that could not start", () => {
  const wait = (limits: LimitWaits) => {
    limits.note("claude", { type: "quota", status: "exhausted", resetsAt: Date.now() + HOUR });
    limits.ended("a", { quota: true, turn: 1, cli: "claude", bypass: false, pictures: false, auto: false });
  };
  const make = () => new LimitWaits({ dataDir: dirOf(), send: async () => "later", tell: () => {} });
  const turn = (limits: LimitWaits, n: number, failed: boolean) => limits.ended("a", { quota: false, turn: n, cli: "codex", bypass: false, pictures: false, auto: false, failed });

  it("gives the chat back to the one it waited for, and is left out for a while", () => {
    const limits = make();
    wait(limits);
    limits.picked("a", "codex", {});
    limits.moved("a", 2);
    expect(limits.shown("a")).toBeUndefined();
    turn(limits, 2, true);
    expect(limits.shown("a")).toMatchObject({ cli: "claude", at: expect.any(Number) });
    expect(limits.table.get("codex").not_ready_until).toBeGreaterThan(Date.now());
  });

  it("still goes on by itself when Studio says again which AI it shows, not when another is picked", () => {
    const limits = make();
    wait(limits);
    limits.picked("a", "codex", {});
    limits.fell("a", 2, "codex");
    limits.picked("a", "codex", {});
    expect(limits.goesOn("a")).toBe(true);
    limits.picked("a", "agy", {});
    expect(limits.goesOn("a")).toBe(false);
    limits.picked("a", "codex", {});
    expect(limits.goesOn("a"), "picked anew").toBe(false);
  });

  it("is out from the start: the chat waits for its own, unless that one does not open by itself", () => {
    const out = (limits: LimitWaits) => {
      limits.note("codex", { type: "quota", status: "exhausted", resetsAt: Date.now() + 5 * 24 * HOUR });
      limits.moved("a", 2);
      limits.ended("a", { quota: true, turn: 2, cli: "codex", bypass: false, pictures: false, auto: false });
    };
    const limits = make();
    wait(limits);
    out(limits);
    expect(limits.shown("a")).toMatchObject({ cli: "claude", at: expect.any(Number) });
    expect(limits.table.get("codex").not_ready_until).toBeUndefined();
    const off = make();
    wait(off);
    off.off("a");
    out(off);
    expect(off.shown("a")).toMatchObject({ cli: "codex", off: "far" });
  });

  it("refused before its message was written: the same, whichever comes first", () => {
    const limits = make();
    wait(limits);
    limits.fell("a", 2, "codex");
    limits.moved("a", 2);
    expect(limits.goesOn("a")).toBe(true);
  });

  it("not once it did something, and not for an old wait", () => {
    const limits = make();
    wait(limits);
    limits.moved("a", 2);
    limits.answered("a");
    turn(limits, 2, true);
    expect(limits.shown("a")).toBeUndefined();
    turn(limits, 3, true);
    expect(limits.shown("a")).toBeUndefined();
  });
});
