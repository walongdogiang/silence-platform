---
paths:
  - "apps/studio/src/**"
  - "apps/studio/e2e/**"
---

# Checking Studio in the real app

- To check UI behaviour in the running app, write or run a Playwright end-to-end test first (fake AI, no quota). How to run, the fake AI's scripts and how to add a test: `docs/testing-e2e.md`.
- On this machine run only the spec files your change touches: `pnpm --filter @silence/studio test:e2e split.spec.ts` (several names are fine; no `--` before them). Find them with `rg -l "<visible text or feature>" apps/studio/e2e`. CI runs the whole suite on every PR. Run all of it here (`pnpm studio:e2e`) only when CI is red and one spec alone does not show why.
- Use computer use (screenshots and clicks on the desktop) only for what Playwright cannot reach: Windows dialogs and notifications, the tray, drag and drop from Explorer, or judging how a screen looks. Say why in one line before using it.