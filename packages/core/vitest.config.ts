import os from "node:os";
import path from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // Many tests run real git; on a loaded Windows machine the whole suite pushes them past vitest's 5 s default (T-119).
    testTimeout: 30_000,
    // Tests must not read the developer's own ~/.claude/settings.json permission rules.
    env: { CLAUDE_CONFIG_DIR: path.join(os.tmpdir(), "silence-core-tests-no-claude-config") },
  },
});
