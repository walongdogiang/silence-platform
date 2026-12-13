// Shutting down does not wait for a browser that never answers (T-202). playwright-core is mocked,
// so this runs on machines without Edge/Chrome too.
import { afterEach, expect, it, vi } from "vitest";
import { playwrightEngine } from "./playwright.js";

vi.mock("playwright-core", () => ({
  chromium: {
    launch: async () => ({
      on: () => undefined,
      newContext: async () => {
        throw new Error("no context needed");
      },
      close: () => new Promise<void>(() => {}), // a hung Edge
    }),
  },
}));

afterEach(() => vi.useRealTimers());

it("gives up on a browser that does not close", async () => {
  const engine = playwrightEngine();
  await expect(engine.open({ allowed: () => true })).rejects.toThrow("no context needed"); // launches it
  vi.useFakeTimers();
  let done = false;
  void engine.close().then(() => (done = true));
  await vi.advanceTimersByTimeAsync(4_000);
  expect(done).toBe(false); // a slow but working browser still gets its time
  await vi.advanceTimersByTimeAsync(2_000);
  expect(done).toBe(true);
});
