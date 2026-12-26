import { defineConfig } from "@playwright/test";

// End-to-end tests that launch the built Studio (out/) with Electron (T-151); docs/testing-e2e.md.
// Project "fake": scripted Claude (SILENCE_E2E_FAKE_AI), no quota, runs on CI (`pnpm test:e2e`).
// Project "live": the real Claude CLI, run by hand only (`pnpm test:e2e:live`).

// CI runs one group per machine (E2E_GROUP, .github/workflows/ci.yml): the phone specs take half the time.
// The groups cover every fake spec once: a new phone*.spec.ts lands in "phone-more", any other in "studio".
const groups: Record<string, { testMatch: string; testIgnore: string[] }> = {
  all: { testMatch: "*.spec.ts", testIgnore: ["live/**"] },
  phone: { testMatch: "phone.spec.ts", testIgnore: ["live/**"] },
  "phone-more": { testMatch: "phone*.spec.ts", testIgnore: ["live/**", "phone.spec.ts"] },
  studio: { testMatch: "*.spec.ts", testIgnore: ["live/**", "phone*.spec.ts"] },
};
const group = groups[process.env.E2E_GROUP || "all"];
if (!group) throw new Error(`E2E_GROUP must be one of: ${Object.keys(groups).join(", ")}`);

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
    { name: "fake", ...group },
    { name: "live", testMatch: "live/*.spec.ts", timeout: 180_000 },
  ],
});
