import { describe, expect, it } from "vitest";
import { MAX_STEP_CHARS, MAX_STEPS, nextSteps, stepsTool } from "./steps.js";

const list = { steps: ["Read", "Write", "Test"], current: 0 };

describe("the list of steps (T-348)", () => {
  it("starts with a whole list, then moves on with `current` alone", () => {
    expect(nextSteps({ steps: ["Read", " Write \n code ", "Test"], current: "1" }, undefined)).toEqual({ steps: ["Read", "Write code", "Test"], current: 0 });
    expect(nextSteps({ current: "3" }, list)).toEqual({ ...list, current: 2 });
    expect(nextSteps({ current: " Done " }, list)).toEqual({ ...list, current: 3 });
    // The model may send a number for the string it was asked for.
    expect(nextSteps({ current: 2 }, list)).toEqual({ ...list, current: 1 });
  });

  it("a new plan replaces the list, at the step it names or at its start", () => {
    expect(nextSteps({ steps: ["A", "B"], current: "2" }, list)).toEqual({ steps: ["A", "B"], current: 1 });
    expect(nextSteps({ steps: ["A", "B"] }, list)).toEqual({ steps: ["A", "B"], current: 0 });
    expect(nextSteps({ steps: ["A", "B"], current: "0" }, undefined)).toEqual({ steps: ["A", "B"], current: 0 });
  });

  it("says what is wrong instead of showing something false", () => {
    expect(nextSteps({ current: "1" }, undefined)).toMatch(/no list yet/);
    expect(nextSteps({ steps: ["", 3], current: "1" }, undefined)).toMatch(/no list yet/);
    for (const current of ["4", "0", "-1", "two", undefined]) expect(nextSteps({ current }, list)).toMatch(/from 1 to 3/);
    expect(nextSteps({ steps: ["A"], current: "2" }, undefined)).toMatch(/from 1 to 1/);
    expect(nextSteps({ steps: Array.from({ length: MAX_STEPS + 1 }, (_, i) => `s${i}`), current: "1" }, undefined)).toMatch(/At most/);
  });

  it("cuts a step that is too long to read at a glance", () => {
    const next = nextSteps({ steps: ["x".repeat(500)], current: "1" }, undefined);
    expect(typeof next === "string" ? 0 : next.steps[0]!.length).toBe(MAX_STEP_CHARS);
  });

  it("answers the AI in a line; a mistake is an error it can correct", async () => {
    const tool = stepsTool((args) => nextSteps(args, list));
    await expect(tool.run({ current: "2" })).resolves.toEqual({ text: "Shown: step 2 of 3." });
    await expect(tool.run({ current: "done" })).resolves.toEqual({ text: "Shown: all steps done." });
    await expect(tool.run({ current: "9" })).resolves.toMatchObject({ isError: true });
  });
});
