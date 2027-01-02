// How much each AI has left (T-415.2): the rules of the table, and asking an AI that does not say it by itself.
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { UsageGroup } from "../backends/types.js";
import { FRESH_MS, groupOf, LimitTable, mostLeft, NOT_READY_MS, stillHolds } from "./limitTable.js";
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

  it("keeps every limit that was told, apart from what decides when a chat goes on (T-438)", async () => {
    const t = table();
    const on = (account: string) => ({ cli: "claude", account });
    const week = { name: "seven_day", used: 0.9, at: T0, resets_at: T0 + 90 * HOUR };
    t.table.report(on("a"), { type: "quota", status: "ok", utilization: 0.9, windows: [{ name: "five_hour", used: 1, resetsAt: T0 + HOUR }, { name: "seven_day", used: 0.9, resetsAt: T0 + 90 * HOUR }] });
    expect(t.table.get(on("a"))).toEqual({ use: { at: T0, used: 0.9 } });
    expect(JSON.stringify(t.table.byAccount())).not.toContain("five_hour");
    t.table.worked(on("a"), T0 + 5); // says nothing of which limit it counted in
    expect(t.table.windows(on("a"))).toHaveLength(2);
    t.now += 1000;
    t.table.report(on("a"), { type: "quota", status: "ok", utilization: 0.1, windows: [{ name: "five_hour", used: 0.1 }] });
    await t.table.settle();
    const again = table(t.dir).table;
    expect(again.windows(on("a"))).toEqual([{ name: "five_hour", used: 0.1, at: T0 + 1000 }, week]);
    expect(again.windows(on("b"))).toEqual([]);
    t.now += 24 * HOUR; // another plan: the week is not named any more
    t.table.report(on("a"), { type: "quota", status: "ok", utilization: 0.1, windows: [{ name: "30d", used: 0.1 }] });
    expect(t.table.windows(on("a")).map((w) => w.name)).toEqual(["30d"]);
    t.table.forget(on("a"));
    await t.table.settle();
    expect(table(t.dir).table.windows(on("a"))).toEqual([]);
  });

  it("a used-up group of agy is still told after a turn in another group; number and groups have one time (T-438)", () => {
    let now = T0;
    const t = new LimitTable(dirOf(), () => now++);
    t.used("agy", { used: 0.2 }, [{ name: "A", used: 1, resetsAt: T0 + 72 * HOUR }, { name: "B", used: 0.2 }]);
    expect(t.windows("agy").map((w) => w.at)).toEqual([t.get("agy").use!.at, t.get("agy").use!.at]);
    t.worked("agy", T0 + HOUR);
    expect(t.windows("agy").map((w) => w.name)).toEqual(["A", "B"]);
  });

  it("two reports at once: the file has the last one", async () => {
    const t = table();
    for (const u of [0.1, 0.2, 0.3]) t.table.report("codex", { type: "quota", status: "ok", utilization: u });
    await t.table.settle();
    expect(JSON.parse(readFileSync(path.join(t.dir, "limits.json"), "utf8")).rows.codex.shared.use.used).toBe(0.3);
  });

  it("a turn that ended well clears what was reported before it, not during it", () => {
    const t = table();
    t.table.report("claude", { type: "quota", status: "exhausted", utilization: 1 });
    t.table.worked("claude", T0 - 5);
    expect(t.table.get("claude").out, "another chat ran out while this turn ran").toBeDefined();
    t.table.worked("claude", T0 + 5);
    expect(t.table.all()).toEqual({});
    t.table.report("claude", { type: "quota", status: "ok", utilization: 0.5 });
    t.table.notReady("claude");
    t.table.worked("claude", T0 + 5);
    expect(t.table.get("claude").not_ready_until).toBeUndefined();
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
    t.limits.account("agy", "b");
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

  it("does not say by itself that the AI is out, nor take a reset away that the AI named", async () => {
    const t = setup();
    t.limits.fresh(["agy"]);
    t.asked[0]!.answer([group(1)]);
    await tick();
    expect(t.limits.table.get("agy")).toEqual({ use: { at: T0, used: 1 } });
    t.limits.note("agy", { type: "quota", status: "exhausted", resetsAt: T0 + 139 * HOUR });
    t.go(FRESH_MS);
    t.limits.fresh(["agy"]);
    t.asked[1]!.answer([group(1)]);
    await tick();
    expect(t.limits.table.get("agy").out).toEqual({ at: T0, resets_at: T0 + 139 * HOUR });
    expect(t.limits.until("agy")).toBe(T0 + 139 * HOUR);
  });

  it("a later look gives the chat its time when the first answer failed or came too early", async () => {
    for (const first of [(a: { fail: () => void }) => a.fail(), (a: { answer: (g: UsageGroup[]) => void }) => a.answer([group(0.99, T0 + HOUR)])]) {
      const t = setup();
      t.over();
      first(t.asked[0]!);
      await tick();
      expect(t.limits.shown("a")).toMatchObject({ off: "unknown" });
      t.go(FRESH_MS);
      t.limits.fresh(["agy"]);
      t.asked[1]!.answer([group(1, T0 + HOUR)]);
      await tick();
      expect(t.limits.shown("a")).toMatchObject({ resets_at: T0 + HOUR, at: expect.any(Number) });
      expect(t.limits.table.get("agy").out).toEqual({ at: T0, resets_at: T0 + HOUR });
    }
  });

  it("an answer that comes after a turn that ended well does not lock the AI", async () => {
    const t = setup();
    t.over();
    t.limits.back("agy");
    t.asked[0]!.answer([group(1, T0 + HOUR)]);
    await tick();
    expect(t.limits.table.get("agy").out).toBeUndefined();
    expect(t.limits.isOut("agy")).toBe(false);
  });

  it("the answer of the old account is dropped", async () => {
    const t = setup();
    t.over();
    t.limits.account("agy", "b");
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
    expect(t.limits.table.get("agy"), "and no number: it depends on the model").toEqual({ out: { at: T0 } });
  });
});

describe("by account (T-418.3)", () => {
  it("what is known of an account that was not in use runs out", () => {
    const use = { at: T0, used: 0.5 };
    expect(stillHolds({ use, out: { at: T0 } }, T0 + HOUR - 1)).toEqual({ use, out: { at: T0 } });
    expect(stillHolds({ use, out: { at: T0 } }, T0 + HOUR)).toEqual({ use });
    expect(stillHolds({ use: { ...use, resets_at: T0 + 9 * HOUR }, out: { at: T0, resets_at: T0 + 2 * HOUR } }, T0 + 6 * HOUR)).toEqual({ use: { ...use, resets_at: T0 + 9 * HOUR } });
    expect(stillHolds({ use }, T0 + 5 * HOUR)).toEqual({});
  });

  it("the account with the most left: known before unknown, none that is out or was refused", () => {
    const ids = (...x: string[]) => x.map((id) => ({ id }));
    const use = (used: number) => ({ use: { at: T0, used, resets_at: T0 + HOUR } });
    const rows = { low: use(0.9), high: use(0.25), out: { out: { at: T0, resets_at: T0 + HOUR } }, full: use(1), refused: { not_ready_until: T0 + 5 } };
    expect(mostLeft(ids("new", "low", "out", "high"), rows, T0)).toEqual({ id: "high", left: 75 });
    expect(mostLeft(ids("out", "new", "full"), rows, T0)).toEqual({ id: "new" });
    expect(mostLeft(ids("out", "full", "refused"), rows, T0)).toBeUndefined();
    expect(mostLeft(ids("out"), rows, T0 + HOUR), "its limit has reset").toEqual({ id: "out" });
  });
});
