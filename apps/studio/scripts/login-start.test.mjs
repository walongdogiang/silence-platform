import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const { keepRunning, WAITS_MS } = createRequire(import.meta.url)("./login-start.cjs");

/** `runs`: how long each Studio ran and whether the user quit it. */
function fake(runs) {
  let t = 0;
  const waits = [];
  const deps = {
    run: async () => {
      const [ms, quit] = runs.shift();
      t += ms;
      return quit;
    },
    wait: async (ms) => void ((t += ms), waits.push(ms)),
    now: () => t,
    log: () => {},
  };
  return { deps, waits };
}

describe("login-start (T-349)", () => {
  it("ends when the user quits the Studio", async () => {
    const { deps, waits } = fake([[5_000, true]]);
    expect(await keepRunning(deps)).toBe("quit");
    expect(waits).toEqual([]);
  });

  it("starts a Studio that ended by itself again, three times, then stops", async () => {
    const { deps, waits } = fake([[1, false], [1, false], [1, false], [1, false]]);
    expect(await keepRunning(deps)).toBe("gave up");
    expect(waits).toEqual(WAITS_MS);
  });

  it("counts anew after a Studio that ran well", async () => {
    const { deps, waits } = fake([[1, false], [1, false], [60 * 60_000, false], [1, true]]);
    expect(await keepRunning(deps)).toBe("quit");
    expect(waits).toEqual([WAITS_MS[0], WAITS_MS[1], WAITS_MS[0]]);
  });
});
