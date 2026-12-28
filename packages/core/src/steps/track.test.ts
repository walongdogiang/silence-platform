import path from "node:path";
import { describe, expect, it } from "vitest";
import { StepTrack } from "./track.js";

const S = ["Fix", "Test", "Docs"];
function setup() {
  let at = 0;
  const cwd = path.resolve("/w");
  const t = new StepTrack(() => cwd, () => at);
  const go = (s: number) => (at += s * 1000);
  const ms = () => t.view()!.work.map((w) => w && w.ms);
  return { t, go, ms, cwd, set: (current: number, steps = S) => (t.announce(), t.set({ steps, current })) };
}

describe("StepTrack: time", () => {
  it("counts each step, also one it comes back to", () => {
    const { t, go, ms, set } = setup();
    set(0);
    go(5);
    set(1);
    go(3);
    set(0);
    go(2);
    expect(t.end()!.work.map((w) => w && w.ms)).toEqual([7000, 3000, null]);
    go(99);
    expect(ms()).toEqual([7000, 3000, null]);
  });

  it("gives no time to a step it jumped over", () => {
    const { t, go, set } = setup();
    set(0);
    go(1);
    set(2);
    go(1);
    expect(t.end()!.work.map((w) => w && w.ms)).toEqual([1000, null, 1000]);
  });

  it("leaves out the wait for the user", () => {
    const { t, go, set } = setup();
    set(0);
    go(1);
    expect(t.waiting(true)!.work[0]).toMatchObject({ ms: 1000 });
    expect(t.waiting(true)).toBeUndefined();
    expect(t.view()!.work[0]).not.toHaveProperty("since");
    go(3600);
    expect(t.waiting(false)!.work[0]).toMatchObject({ ms: 1000, since: 3_601_000 });
    go(1);
    expect(t.end()!.work[0]!.ms).toBe(2000);
  });

  it("keeps a step's time when the plan changes around it", () => {
    const { t, go, set } = setup();
    set(0);
    go(4);
    set(1, ["Look around", "Fix", "Test"]);
    go(1);
    expect(t.view()!.work.map((w) => w && w.ms)).toEqual([null, 4000, null]);
    expect(t.end()!.work.map((w) => w && w.ms)).toEqual([null, 5000, null]);
  });

  it("the current one runs on from a moment, an ended turn has none", () => {
    const { t, set } = setup();
    expect(set(0).work[0]).toMatchObject({ ms: 0, since: 0 });
    expect(t.end()!.work[0]).not.toHaveProperty("since");
  });
});

describe("StepTrack: work", () => {
  it("puts a call made in one message with the update into the new step", () => {
    const { t, set, cwd } = setup();
    set(0);
    t.toolStart("1", "edit", { path: path.join(cwd, "src", "a.ts") });
    t.toolEnd("1", true);
    t.announce();
    t.toolStart("2", "shell", { command: "pnpm  test\n" });
    t.set({ steps: S, current: 1 });
    t.toolEnd("2", false);
    const [fix, test] = t.end()!.work;
    expect(fix).toMatchObject({ files: ["src/a.ts"], commands: [] });
    expect(test).toMatchObject({ files: [], commands: [{ text: "pnpm test", ok: false }] });
  });

  it("does not show a file whose change failed, nor a secret in a command", () => {
    const { t, set } = setup();
    set(0);
    t.toolStart("1", "write", { path: "a.ts" });
    t.toolEnd("1", false);
    t.toolStart("2", "shell", { command: "curl -H 'Authorization: Bearer sk-ant-api03-abcdefghijklmnopqrstuv'" });
    t.toolEnd("2", true);
    const w = t.view()!.work[0]!;
    expect(w.files).toEqual([]);
    expect(w.commands[0]!.text).not.toContain("abcdefghijklmnop");
  });

  it("says nothing of a call that waits for a yes, nor of one that got a no", () => {
    const { t, set } = setup();
    set(0);
    t.toolStart("1", "edit", { path: "a.ts" });
    t.toolStart("2", "shell", { command: "npm install left-pad" });
    expect(t.view()!.work[0]).toMatchObject({ files: [], commands: [] });
    t.refused("2");
    t.toolEnd("1", false);
    t.toolEnd("2", false);
    expect(t.end()!.work[0]).toMatchObject({ files: [], commands: [] });
  });

  it("does not say how a command in the background ended", () => {
    const { t, set } = setup();
    set(0);
    t.toolStart("1", "shell", { command: "pnpm test" });
    t.toolEnd("1", true, true);
    expect(t.end()!.work[0]!.commands).toEqual([{ text: "pnpm test" }]);
  });

  it("keeps what is done after an update that was refused in the step it is on", () => {
    const { t, set } = setup();
    set(0);
    t.announce();
    t.settle();
    t.toolStart("1", "shell", { command: "pnpm test" });
    t.toolEnd("1", true);
    set(1);
    // Told only after it ran, and the turn ends.
    t.announce();
    t.toolStart("2", "edit", { path: "b.ts" });
    t.toolEnd("2", true);
    expect(t.end()!.work).toMatchObject([{ commands: [{ text: "pnpm test", ok: true }] }, { files: ["b.ts"] }, null]);
  });

  it("takes two steps with the same words for two", () => {
    const { t, go, set } = setup();
    set(1);
    go(5);
    set(2, ["Fix", "Test", "Docs", "Test"]);
    expect(t.end()!.work.map((w) => w && w.ms)).toEqual([null, 5000, 0, null]);
  });
});
