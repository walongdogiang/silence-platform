import { describe, expect, it } from "vitest";
import { JobWatch } from "./jobWatch";

describe("keeping the PC awake for away jobs (T-280.9)", () => {
  const watch = () => {
    const calls: boolean[] = [];
    return { calls, w: new JobWatch((on) => calls.push(on)) };
  };

  it("from the first running job to the last", () => {
    const { calls, w } = watch();
    w.list({ jobs: [{ id: "old", state: "done" }] });
    expect(calls).toEqual([]);
    w.changed({ id: "a", job: { id: "a", state: "running" } });
    w.changed({ id: "a", job: { id: "a", state: "running" } });
    expect(calls).toEqual([true]);
    w.changed({ id: "a", job: { id: "a", state: "needs_you" } });
    expect(calls).toEqual([true, false]);
  });

  it("a job already running when the core answers, one thrown away, and a core that stops", () => {
    const { calls, w } = watch();
    w.list({ jobs: [{ id: "a", state: "running" }] });
    w.changed({ id: "a", gone: true });
    w.changed({ id: "b", job: { state: "running" } });
    w.down();
    expect(calls).toEqual([true, false, true, false]);
  });

  it("also while a job only waits for the usage limit, and not once it waits for the user (T-280.4)", () => {
    const { calls, w } = watch();
    // Cut off by a restart, it is "running" from the first answer of the new core.
    w.list({ jobs: [{ id: "a", state: "running", step: "preparing" }] });
    w.changed({ id: "a", job: { state: "running", step: "waiting", wait: { retry_at: "x" } } });
    expect(calls).toEqual([true]);
    w.changed({ id: "a", job: { state: "needs_you", paused: true, in_sandbox: true } });
    expect(calls).toEqual([true, false]);
    w.changed({ id: "a", job: { state: "running", step: "preparing" } });
    expect(calls).toEqual([true, false, true]);
  });

  it("ignores what it does not understand", () => {
    const { calls, w } = watch();
    for (const x of [null, undefined, 1, {}, { jobs: 1 }, { jobs: [null, { state: "running" }] }]) {
      w.list(x);
      w.changed(x);
    }
    expect(calls).toEqual([]);
  });
});
