import os from "node:os";
import path from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // Tests must not read the developer's own ~/.claude/settings.json permission rules.
    env: { CLAUDE_CONFIG_DIR: path.join(os.tmpdir(), "silence-core-tests-no-claude-config") },
  },
});
