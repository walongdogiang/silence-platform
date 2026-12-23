// Files of a job's result the user should read before taking it (T-280.9): files that are known to run by themselves,
// packages, tests, and the settings of checks. Judged by path alone, so the list is there even when the project's folder
// is not. It is a help for reading, not a complete list, and the screen says so.
import type { FileChange } from "./repo.js";

export type WatchReason = "runs" | "link" | "packages" | "tests" | "check_config";
export interface WatchFile {
  path: string;
  why: WatchReason;
}

const names = (...n: string[]) => new Set(n);
/** Anything below a folder with one of these names, at any depth. */
const RUN_DIRS = names(".github", ".githooks", ".husky", ".circleci", ".devcontainer", ".vscode", ".idea", ".cursor", ".claude", ".codex", ".agents", ".silence", "scripts");
const RUN_FILES = names(
  ".mcp.json", "claude.md", "agents.md", "gemini.md", ".gitattributes", ".gitmodules", ".gitlab-ci.yml", "azure-pipelines.yml", "jenkinsfile", ".pre-commit-config.yaml", "lefthook.yml",
  ".npmrc", ".yarnrc", ".yarnrc.yml", ".pnpmfile.cjs", "pnpm-workspace.yaml", ".envrc", ".env", "makefile", "justfile", "taskfile.yml", "dockerfile", "docker-compose.yml", "compose.yaml",
  "build.rs", "setup.py", "cmakelists.txt", "gradlew",
);
const RUN_ENDS = /\.(ps1|psm1|cmd|bat|sh|bash|vbs|reg|gradle|gradle\.kts|csproj|props|targets)$/;
const PACKAGE_FILES = names(
  "package.json", "pnpm-lock.yaml", "package-lock.json", "npm-shrinkwrap.json", "yarn.lock", "bun.lock", "bun.lockb", "cargo.toml", "cargo.lock", "pyproject.toml", "poetry.lock", "uv.lock",
  "go.mod", "go.sum", "gemfile", "gemfile.lock", "composer.json", "composer.lock", "packages.lock.json",
);
const TEST_DIRS = names("test", "tests", "__tests__", "e2e", "__snapshots__", "__mocks__");
const TEST_FILE = /(^|\/)(test_[^/]*|conftest\.py|[^/]*[._](test|spec|testkit)\.[^/]+)$/;
const CHECK_FILE = /(^|\/)([^/]*\.config\.[^/]+|tsconfig[^/]*\.json|\.(eslint|prettier|mocha|babel)rc[^/]*|pytest\.ini|tox\.ini|biome\.json)$/;

/** As Windows opens it: no case, no dots or spaces at the end of a part. */
const windowsPath = (p: string) => p.toLowerCase().split("/").map((s) => s.replace(/[. ]+$/, "")).join("/");

export function watchReason(file: Pick<FileChange, "path" | "kind">): WatchReason | null {
  const p = windowsPath(file.path);
  const parts = p.split("/");
  const name = parts.pop()!;
  // `SCRIPT~1` is a short name Windows takes for `scripts`.
  if (/~\d/.test(p) || parts.some((d) => RUN_DIRS.has(d)) || RUN_FILES.has(name) || RUN_ENDS.test(name) || name.startsWith(".env.")) return "runs";
  if (file.kind === "symlink") return "link"; // leads to another place, whatever it is called
  if (PACKAGE_FILES.has(name) || /^requirements[^/]*\.txt$/.test(name)) return "packages";
  if (parts.some((d) => TEST_DIRS.has(d)) || TEST_FILE.test(p)) return "tests";
  return CHECK_FILE.test(p) ? "check_config" : null;
}

export function watchFiles(files: FileChange[]): WatchFile[] {
  return files.flatMap((f) => {
    const why = watchReason(f);
    return why ? [{ path: f.path, why }] : [];
  });
}
