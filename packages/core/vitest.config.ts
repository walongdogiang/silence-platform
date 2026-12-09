import os from "node:os";
import path from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // Many tests run real git; on a loaded Windows machine the whole suite pushes them past vitest's 5 s default (T-119).
    testTimeout: 30_000,
    // Tests must not read the developer's own ~/.claude/settings.json permission rules.
    env: {
      CLAUDE_CONFIG_DIR: path.join(os.tmpdir(), "silence-core-tests-no-claude-config"),
      // No background `git maintenance` / `gc --auto` after each commit in the tests' throwaway repos:
      // on Windows it made the whole suite ~30% slower (T-183). Inherited by every git the tests spawn.
      GIT_CONFIG_COUNT: "2",
      GIT_CONFIG_KEY_0: "maintenance.auto",
      GIT_CONFIG_VALUE_0: "false",
      GIT_CONFIG_KEY_1: "gc.auto",
      GIT_CONFIG_VALUE_1: "0",
    },
  },
});
