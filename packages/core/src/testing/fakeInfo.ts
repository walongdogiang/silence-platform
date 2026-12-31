// What a fake AI of a test says about itself: the features of the real adapter of that name. Not `decide` and `planTool`: most fakes run
// their calls without asking and hand in no plan, so a test whose fake does says so. `tellsOutside` is the same on every system, unlike that of Codex.
import { AGY_CAPABILITIES } from "../backends/agy/index.js";
import { CLAUDE_CAPABILITIES } from "../backends/claude/index.js";
import { CODEX_CAPABILITIES } from "../backends/codex/index.js";
import type { Backend, Capabilities } from "../backends/types.js";
import { AGY_FILES } from "../repoConfig/agy.js";
import { type RepoFiles, SETTINGS_FILES } from "../repoConfig/review.js";

const NAMES: Record<string, string> = { claude: "Claude", codex: "Codex", agy: "Antigravity" };
const KNOWN: Record<string, Capabilities> = { claude: CLAUDE_CAPABILITIES, codex: CODEX_CAPABILITIES, agy: AGY_CAPABILITIES };
const FILES: Record<string, RepoFiles> = { claude: SETTINGS_FILES, codex: SETTINGS_FILES, agy: AGY_FILES };

export function fakeInfo(id: string, over: Partial<Capabilities> = {}): Backend["info"] {
  const { decide: _d, planTool: _p, ...known } = KNOWN[id] ?? ({} as Capabilities);
  return { id, name: NAMES[id] ?? id, version: "0", capabilities: { ...known, ...(KNOWN[id] ? { tellsOutside: true } : {}), ...over } as Capabilities, ...(FILES[id] ? { repoConfig: FILES[id] } : {}) };
}
