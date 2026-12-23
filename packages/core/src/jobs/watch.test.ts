import { describe, expect, it } from "vitest";
import { watchFiles, watchReason } from "./watch.js";

describe("files to read before taking a result", () => {
  it.each([
    [".github/workflows/ci.yml", "runs"],
    [".githooks/post-checkout", "runs"],
    ["packages/a/.claude/settings.json", "runs"],
    [".GitHub/workflows/ci.yml", "runs"],
    ["Scripts./build.js", "runs"],
    ["SCRIPT~1/build.js", "runs"],
    ["claude.md", "runs"],
    ["tools/Run.PS1", "runs"],
    [".env.local", "runs"],
    ["package.json", "packages"],
    ["apps/x/Package.json", "packages"],
    ["pnpm-lock.yaml", "packages"],
    ["requirements-dev.txt", "packages"],
    ["src/a.test.ts", "tests"],
    ["src/a_test.go", "tests"],
    ["tests/data.json", "tests"],
    ["conftest.py", "tests"],
    ["electron.vite.config.ts", "check_config"],
    ["tsconfig.build.json", "check_config"],
    ["src/config.ts", null],
    ["src/hooks/useJobs.ts", null],
    ["docs/latest.md", null],
    ["src/contest.ts", null],
  ])("%s → %s", (path, why) => expect(watchReason({ path })).toBe(why));

  it("names a link whatever it is called", () => {
    expect(watchFiles([{ path: "docs/a", change: "added", added: 1, removed: 0, kind: "symlink" }, { path: "b.ts", change: "added", added: 1, removed: 0 }])).toEqual([{ path: "docs/a", why: "link" }]);
  });
});
