// Where one renderer `silence-rpc` call goes. Since T-034 every chat runs on the TS core (Claude through
// the Agent SDK); the Rust Engine and the `SILENCE_CORE=0` way back are gone. Main answers `core.status`
// itself and renames the two methods the renderer still calls by their Engine-era names.

export type Route =
  | { to: "core"; method: string; params: Record<string, unknown> }
  /** Answered in main. */
  | { to: "local"; result: unknown }
  | { to: "error"; message: string };

export const CORE_DOWN = "the core is not running (see Output)";

/** Core methods the renderer may call as they are (`repo_config.*` stay with main's review dialog). */
const PASS = new Set([
  // Settings → Accounts (T-227): the core refuses them to remote clients.
  "accounts.add",
  "accounts.add_cancel",
  "accounts.list",
  "accounts.remove",
  "accounts.rename",
  "accounts.switch",
  "accounts.verify",
  "accounts.verify_check",
  "accounts.verify_continue",
  // Settings → AIs (T-367.8): the core refuses all but the list to remote clients.
  "ai.accept",
  "ai.add",
  "ai.check",
  "ai.check_cancel",
  "ai.limits",
  "ai.list",
  "ai.remove",
  "core.data_dir",
  "core.set_auto_continue",
  "core.set_limit",
  // Remote control and Settings → Phone (T-015.3, T-345): the core refuses them to remote clients.
  "remote.answer",
  "remote.set",
  "remote.status",
  "phone.set",
  "phone.settings",
  // Settings → AI roles (T-413): the core refuses them to remote clients.
  "role.list",
  "fs.tree",
  "fs.list",
  "fs.git_status",
  "fs.watch",
  "fs.unwatch",
  "fs.read",
  "fs.read_image",
  // Away jobs (T-280.9): the core refuses them to remote clients. `job.start` has its own case below.
  "job.branch",
  "job.check",
  "job.diff",
  "job.discard",
  "job.get",
  "job.list",
  "job.push",
  "job.push_check",
  "job.resume",
  "job.stop",
  // The sandbox of away jobs (T-286): the core refuses them to remote clients.
  "sandbox.cancel",
  "sandbox.check",
  "sandbox.install",
  "sandbox.setup",
  "sandbox.sign_in",
  "lesson.apply",
  // Settings → Tools (T-379.5): the core refuses them to remote clients, and answers with no secret.
  "mcp.approve",
  "mcp.check",
  "mcp.check_cancel",
  "mcp.list",
  "mcp.remove",
  "mcp.reset",
  "mcp.revoke",
  "mcp.save",
  "mcp.set_enabled",
  "mcp.tools",
  "metrics.summary",
  "models.list",
  "permissions.rules",
  "pr.attach",
  "pr.detach",
  "pr.list",
  "pr.refresh",
  "profile.status",
  "session.abort",
  "session.answer",
  "session.archive",
  // The Changes tab (T-372.4).
  "session.changed_file",
  "session.changes",
  "session.close",
  "session.compact",
  "session.context",
  // Chats cut off when 5ilence went away (T-359).
  "session.cut_off",
  "session.delete",
  "session.external",
  "session.external_messages",
  "session.folder",
  "session.fork",
  "session.halt",
  // A chat the phone opened, read after the page reloaded (T-327.5).
  "session.history",
  "session.list",
  // Cards still waiting after the page reloaded (T-213).
  // The block at the top of the history column (T-351.2).
  "session.output_path",
  "session.overview",
  "session.pending",
  "session.permission",
  // The AI the phone picked is shown (T-415.5).
  "session.pick_taken",
  "session.prompt",
  "session.prune",
  "session.rename",
  "session.rewind",
  "session.rewind_preview",
  "session.rewind_undo",
  "session.rewind_state",
  "session.search",
  "session.set_mode",
  "session.set_permission",
  "session.stop_background",
  "session.child",
  "session.stop_child",
  "session.summarize",
  // What the page missed or had not saved (T-381).
  "session.sync",
  // The phone's messages that wait (T-327.6).
  "session.limit_cancel",
  "session.waiting_remove",
  "session.waiting_send",
  "terminal.resize",
  "terminal.run",
  "terminal.run_report",
  "terminal.run_stop",
  "terminal.runs",
  "terminal.start",
  "terminal.write",
  "worktree.discard",
  "worktree.merge",
  "worktree.status",
]);

/**
 * Picker model id → Claude Code model. Ids saved before T-034 (`claude-opus`, `claude-opus@cli`,
 * `claude-opus@api`) become the alias (`opus`); an alias with a variant (`sonnet[1m]`) or a full Claude id
 * passes through; anything else (`default`, `auto`, other vendors) means the default model of the user's
 * Claude Code.
 */
export function toCoreModel(model: unknown): string | undefined {
  if (typeof model !== "string" || !model) return undefined;
  const alias = model.match(/^claude-(opus|sonnet|haiku|fable)(?:@(?:cli|api))?$/);
  if (alias) return alias[1];
  if (/^(opus|sonnet|haiku|fable)(\[\w+\])?$/.test(model)) return model;
  if (/^claude-[a-z]+-\d[\w.-]*$/.test(model)) return model;
  return undefined;
}

/** The model of the picker as the core takes it; "" = the default one of that AI. */
function coreModel(cli: unknown, model: unknown): string {
  if (cli === undefined || cli === "claude") return toCoreModel(model) ?? "";
  return typeof model === "string" && model !== "auto" ? model : "";
}

/** `session.prompt` `reviewers` (T-133): Claude model ids mapped by `toCoreModel`, rows without a model dropped. */
export function coreReviewers(list: unknown[]): unknown[] {
  return list.flatMap((r) => {
    const x = record(r);
    if (x.cli !== "claude") return [x];
    const model = toCoreModel(x.model);
    return model ? [{ ...x, model }] : [];
  });
}

function record(params: unknown): Record<string, unknown> {
  return typeof params === "object" && params !== null ? (params as Record<string, unknown>) : {};
}

/**
 * What the renderer is told of a failed call. For `mcp.*` and `ai.*` also which refusal it is (`McpErrorCode`, `AiErrorCode`) and a
 * server's own words, masked by the core: Settings → Tools and AIs do something else for each.
 */
export function rpcError(method: string, err: unknown): { error: string; code?: string; detail?: string } {
  const error = err instanceof Error ? err.message : String(err);
  if (!/^(?:mcp|ai)\./.test(method)) return { error };
  const { code, detail } = record((err as { data?: unknown } | null | undefined)?.data);
  return { error, ...(typeof code === "string" ? { code } : {}), ...(typeof detail === "string" ? { detail } : {}) };
}

export function routeRpc(method: string, params: unknown, coreOn: boolean): Route {
  if (method === "core.status") return { to: "local", result: { running: coreOn } };
  if (!coreOn) return { to: "error", message: CORE_DOWN };
  const p = record(params);
  if (method === "session.create") {
    const model = coreModel(p.cli, p.model);
    return {
      to: "core",
      method,
      params: {
        workspace: p.workspace,
        ...(p.mode ? { mode: p.mode } : {}),
        ...(model ? { model } : {}),
        ...(p.effort ? { effort: p.effort } : {}),
        // Whose model and effort these are (T-367.3): the core opens the chat on an AI of its own choice.
        ...(typeof p.cli === "string" ? { cli: p.cli } : {}),
        ...(p.permission ? { permission: p.permission } : {}),
        // Worktree for this chat: auto (default), on, off (roadmap 1.11).
        ...(p.worktree === "on" || p.worktree === "off" || p.worktree === "auto" ? { worktree: p.worktree } : {}),
        // Continue a Claude desktop / terminal session in 5ilence (roadmap 1.10).
        ...(typeof p.resume_backend_session === "string" ? { resume_backend_session: p.resume_backend_session } : {}),
        // Reopen a chat of an earlier run: same id, its Claude session resumed (T-032.2).
        ...(typeof p.reopen_session_id === "string" ? { reopen_session_id: p.reopen_session_id } : {}),
        // That chat or none (T-383).
        ...(p.only_reopen === true ? { only_reopen: true } : {}),
      },
    };
  }
  if (method === "job.start") {
    const { model: picked, ...rest } = p;
    const model = toCoreModel(picked);
    return { to: "core", method, params: { ...rest, ...(model ? { model } : {}) } };
  }
  // Settings → AI roles (T-413): the core keeps the model as the AI takes it, not the id of the picker.
  if (method === "role.set") {
    const { model: picked, ...pick } = record(p.pick);
    const model = coreModel(pick.cli, picked);
    return { to: "core", method, params: { role: p.role, pick: p.pick === null ? null : { ...pick, ...(model ? { model } : {}) } } };
  }
  if (method === "lesson.propose") {
    const { model: picked, ...rest } = p;
    const model = coreModel(p.cli, picked);
    return { to: "core", method, params: { ...rest, ...(model ? { model } : {}) } };
  }
  // The chat's model per turn (T-132): Claude ids are mapped like `session.create`; Codex / agy ids pass as is.
  // Reviewers (T-133) likewise; a Claude reviewer whose model maps to none ("default") is dropped.
  // `session.turn_defaults` (T-015) carries the same picker values, so it is mapped the same way.
  if (method === "session.prompt" || method === "session.turn_defaults") {
    const out: Record<string, unknown> = { ...p };
    if (typeof p.model === "string") out.model = coreModel(p.cli, p.model);
    if (Array.isArray(p.reviewers)) out.reviewers = coreReviewers(p.reviewers);
    return { to: "core", method, params: out };
  }
  // Claude names every session itself: read that name instead of calling a model (T-032.1).
  if (method === "chat.title") return { to: "core", method: "session.title", params: { session_id: p.session_id } };
  if (method === "engine.data_dir") return { to: "core", method: "core.data_dir", params: {} };
  if (PASS.has(method)) return { to: "core", method, params: p };
  return { to: "error", message: `${method} is not available` };
}
