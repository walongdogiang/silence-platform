---
paths:
  - "packages/core/src/risk/**"
  - "packages/core/policy/**"
  - "packages/core/src/permissions/**"
  - "packages/core/src/jobs/**"
  - "packages/core/src/sessions/manager.ts"
  - "packages/protocol/**"
---

# Security: permissions and Risk Engine

Read `docs/security/permissions.md` before changing permission flow; look up codes in `docs/security/risk-catalog.md`.

- Enforcement lives in code, never in prompt text. TS core: `risk/classify.ts` labels a call (tier + codes → level `safe | caution | danger | hard_block`, `permissions/modes.ts::levelOf`); the permission mode turns it into allow / ask / deny (`modeAction`); user rules (`permissions/rules.ts`) run first and deny wins.
- TS core permission modes: `auto` (default) · `manual` · `accept_edits` · `bypass`. Read-only Ask is a work mode (`session.mode === "ask"`, `askModeAllows`), checked after deny rules and the Claude plan-file exception, in every permission mode including Bypass; the Plan work mode is enforced the same way; a legacy `ask` permission maps to Auto + the Ask work mode. Red (`danger`) is asked every time and never offered "Always allow"; an allow rule never covers it. `hard_block` codes (`hard_block` in `default_policy.yaml`) are refused outside Bypass. Bypass: `bypass_countdown` codes ask with a countdown that ends in a refusal, `bypass_ask` codes ask. Unattended: anything that would ask is denied. Repo config never sets the mode; a repo's `.claude/settings.json` rules only add ask/deny.
- Rules for a shell command: allow needs every segment of a compound command to match; ask/deny match any segment (`rules.ts::ruleMatches`). Ask/deny written with Claude's tool names hold for every CLI, by the call's `kind` (`claudeNames`); allow matches `raw.tool` only, so it never opens another CLI (T-294). Ask/deny `Read(p)`, `Edit(p)`, `Write(p)` also judge the files of a shell command (`risk/fileUses.ts`, T-295): only programs in its table count, a file the text does not name for sure asks (`Rule.unsure`); a variable that the line itself surely sets to one literal is read as that literal, only a few plain forms (`risk/shellVars.ts`, T-298), and an allow rule for files never covers a command. A new program that reads or writes files: add a row there and a case in `permissions/rulesShellPaths.test.ts`. Permission rule files are `POLICY_TAMPER` targets.
- Rules only raise a tier. Unknown program/tool → `ask`. Unparseable shell (`$(…)`, backtick subshell, unclosed quote) → `ask`. An allow rule never covers a red call or a `never_remember` code (T-161).
- Every CLI adapter must send each file edit and command to the core before it runs (`Capabilities.decide = "callback"`, ADR 0007 Decision 1); a failure or unknown request is a deny, never an allow, and the CLI's own permission mode is never looser than the core's. Known gaps (Codex MCP servers it cannot override, caught only after they run; agy's own data dir) are listed in the spec; do not add new ones silently.
- Stop (`session.abort`): pending cards are denied and every later call of the turn is denied without a card (`decideInner` step 0). Taint comes from tool results marked `untrusted` and core tools; it lasts for the whole chat (T-162).
- `ToolCall.ownFile` (T-255, T-262) is the only way past `POLICY_TAMPER` in the core data: set only by the agy adapter (`backends/agy/ownFiles.ts::isOwnFile`), for agy's own plan and tool descriptions. Unsure = not set; never set it from tool input.
- RPC never accepts `yolo` (`normalizeMode` → null, `session.set_permission` refuses it). Bypass is only the user's Settings switch; a remote turn never runs in Bypass (`modeOf`).
- Permission card shows the real command; model-written text is never the basis for approval. Highlights in it come only from `risk.segments`, found verbatim (`permissionUi.ts::permMarks`); the client never guesses what is dangerous. A card that a rule asks for (ask rule, or `unsure`) carries it in `risk.rule` and never has `allow_rule`: that rule is matched before any allow rule and would ask again (T-297). Its text may come from the repo: quoted plain text only.
- New tool: add it to `risk/classify.ts` (or it falls into `UNKNOWN_TOOL`); a core tool that returns outside content must report `untrusted`.
- Changing a rule: edit `packages/core/policy/default_policy.yaml` + add cases to `corpus.yaml` (safe and attack) + update `risk-catalog.md`, then `pnpm --filter @silence/core test`.
- Away jobs (T-280.3, `packages/core/src/jobs/`): nobody answers a card, so every risk code is in exactly one of `hard_block`, `away_deny`, `away_allow` (a new code: pick a row). The folders in the sandbox belong to the AI: the core never opens, reads or starts anything by a path in there, processes start only in `jobs/proc.ts`, and nothing falls back to running outside. A result reaches GitHub only through `jobs/publish.ts` (T-280.6): on the user's click in Studio, after its own second look, never the default branch, never with force; what GitHub already has is asked of GitHub, never read from `refs/remotes`.
- Changing the decision flow (`decide` / `decideInner`): add core tests in `sessions/` or `permissions/` and update `docs/security/permissions.md` → Thứ tự quyết định.
