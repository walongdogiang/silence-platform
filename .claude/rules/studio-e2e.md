---
paths:
  - "apps/studio/src/**"
  - "apps/studio/e2e/**"
---

# Checking Studio in the real app

- To check UI behaviour in the running app, write or run a Playwright end-to-end test first: `npm run studio:e2e` (fake AI, no quota). How to run, the fake AI's scripts and how to add a test: `docs/testing-e2e.md`.
- Use computer use (screenshots and clicks on the desktop) only for what Playwright cannot reach: Windows dialogs and notifications, the tray, drag and drop from Explorer, or judging how a screen looks. Say why in one line before using it.