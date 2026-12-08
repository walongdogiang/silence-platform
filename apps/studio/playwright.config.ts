import { defineConfig } from "@playwright/test";

// End-to-end tests that launch the built Studio (out/) with Electron (T-151); docs/testing-e2e.md.
// Project "fake": scripted Claude (SILENCE_E2E_FAKE_AI), no quota, runs on CI (`npm run test:e2e`).
// Project "live": the real Claude CLI, run by hand only (`npm run test:e2e:live`).
export default defineConfig({
  testDir: "e2e",
  workers: 1,
  timeout: 60_000,
  // Each turn takes the chat's undo snapshots with git before the message reaches the AI (end of the
  // last turn + start of this one, ~15 git runs). On a busy Windows machine that alone took 2.5–7.5 s,
  // past Playwright's default 5 s wait (T-159). Waits that must be fast (Stop) keep their own timeout.
  expect: { timeout: 20_000 },
  retries: 0,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  use: { trace: "retain-on-failure", screenshot: "only-on-failure" },
  projects: [
    { name: "fake", testMatch: "*.spec.ts", testIgnore: "live/**" },
    { name: "live", testMatch: "live/*.spec.ts", timeout: 180_000 },
  ],
});
