import { describe, expect, it } from "vitest";
import { CORE_DOWN, routeRpc, rpcError, toCoreModel } from "./coreRoute";

describe("routeRpc (T-034: core only)", () => {
  it("answers core.status in main and fails clearly while the core is down", () => {
    expect(routeRpc("core.status", {}, true)).toEqual({ to: "local", result: { running: true } });
    expect(routeRpc("core.status", {}, false)).toEqual({ to: "local", result: { running: false } });
    expect(routeRpc("session.prompt", { session_id: "s", text: "x" }, false)).toEqual({ to: "error", message: CORE_DOWN });
  });

  it("creates chat sessions with the picked model, mode, permission, worktree and reopen id", () => {
    expect(
      routeRpc("session.create", { workspace: "D:/w", model: "claude-opus@cli", mode: "plan", permission: "auto", worktree: "on", reopen_session_id: "c1", junk: 1 }, true),
    ).toEqual({
      to: "core",
      method: "session.create",
      params: { workspace: "D:/w", mode: "plan", model: "opus", permission: "auto", worktree: "on", reopen_session_id: "c1" },
    });
    expect(routeRpc("session.create", { workspace: "D:/w", reopen_session_id: "c1", only_reopen: true }, true)).toMatchObject({ params: { reopen_session_id: "c1", only_reopen: true } });
    expect(routeRpc("session.create", { workspace: "D:/w", model: "default" }, true)).toEqual({ to: "core", method: "session.create", params: { workspace: "D:/w" } });
    // Another AI's model goes as it is, with whose it is (T-367.3).
    expect(routeRpc("session.create", { workspace: "D:/w", cli: "codex", model: "gpt-a", effort: "high" }, true)).toMatchObject({ params: { cli: "codex", model: "gpt-a", effort: "high" } });
    expect(routeRpc("session.create", { workspace: "D:/w", cli: "acp-nova", model: "auto" }, true)).toMatchObject({ params: { workspace: "D:/w", cli: "acp-nova" } });
  });

  it("passes core methods through, renames the Engine-era ones", () => {
    const p = { session_id: "s", keep_user_turns: 1 };
    for (const m of ["session.rewind", "session.rewind_preview", "session.rewind_undo", "session.rewind_state", "session.search", "remote.status", "remote.set", "remote.answer", "phone.settings", "phone.set", "session.fork", "session.context", "session.folder", "session.overview", "session.output_path", "fs.tree", "fs.list", "fs.git_status", "fs.watch", "fs.unwatch", "terminal.start", "worktree.status", "models.list", "ai.list", "ai.limits", "metrics.summary", "pr.list", "pr.attach", "pr.detach", "pr.refresh", "job.check", "job.list", "job.get", "job.diff", "job.branch", "job.stop", "job.resume", "job.push_check", "job.push", "job.discard"]) {
      expect(routeRpc(m, p, true)).toEqual({ to: "core", method: m, params: p });
    }
    expect(routeRpc("chat.title", { session_id: "s", text: "x" }, true)).toEqual({ to: "core", method: "session.title", params: { session_id: "s" } });
    expect(routeRpc("engine.data_dir", undefined, true)).toEqual({ to: "core", method: "core.data_dir", params: {} });
    expect(routeRpc("session.set_model", { session_id: "s", model: "gpt-x" }, true)).toEqual({ to: "error", message: "session.set_model is not available" }); // removed in T-138
  });

  it("lets the page install the sandbox and sign in there (T-286)", () => {
    for (const m of ["sandbox.setup", "sandbox.check", "sandbox.install", "sandbox.sign_in", "sandbox.cancel"]) expect(routeRpc(m, { cli: "agy" }, true)).toEqual({ to: "core", method: m, params: { cli: "agy" } });
    expect(routeRpc("sandbox.uninstall", {}, true).to).toBe("error");
  });

  it("lets the page keep the shared MCP servers, and tells it which refusal it was (T-379.5)", () => {
    for (const m of ["list", "save", "check", "check_cancel", "approve", "tools", "set_enabled", "revoke", "remove", "reset"]) expect(routeRpc(`mcp.${m}`, { id: "a" }, true)).toEqual({ to: "core", method: `mcp.${m}`, params: { id: "a" } });
    expect(routeRpc("mcp.call", {}, true).to).toBe("error");
    const refused = Object.assign(new Error("it ended"), { data: { code: "ended", detail: "no such file", more: 1 } });
    expect(rpcError("mcp.check", refused)).toEqual({ error: "it ended", code: "ended", detail: "no such file" });
    expect(rpcError("mcp.check", new Error("x"))).toEqual({ error: "x" });
    expect(rpcError("mcp.check", undefined)).toEqual({ error: "undefined" });
    expect(rpcError("job.start", refused)).toEqual({ error: "it ended" });
    // Settings → AIs (T-367.8).
    for (const m of ["accept", "add", "check", "check_cancel", "list", "remove"]) expect(routeRpc(`ai.${m}`, { id: "a" }, true)).toEqual({ to: "core", method: `ai.${m}`, params: { id: "a" } });
    expect(rpcError("ai.add", refused)).toMatchObject({ code: "ended" });
  });

  it("job.start: the picked model mapped, none for Claude's default (T-280.9)", () => {
    const order = { workspace: "w", goal: "g", criteria: ["c"], effort: "high" };
    expect(routeRpc("job.start", { ...order, model: "claude-opus@cli" }, true)).toEqual({ to: "core", method: "job.start", params: { ...order, model: "opus" } });
    expect(routeRpc("job.start", { ...order, model: "default" }, true)).toEqual({ to: "core", method: "job.start", params: order });
  });

  it("lesson.propose: the AI and a model of its own (T-367.10)", () => {
    const base = { workspace: "w", text: "t" };
    const sent = (o: object) => routeRpc("lesson.propose", { ...base, ...o }, true);
    expect(sent({ cli: "claude", model: "claude-opus@cli" })).toEqual({ to: "core", method: "lesson.propose", params: { ...base, cli: "claude", model: "opus" } });
    expect(sent({ cli: "codex", model: "gpt-a" })).toEqual({ to: "core", method: "lesson.propose", params: { ...base, cli: "codex", model: "gpt-a" } });
    expect(sent({ cli: "codex" })).toEqual({ to: "core", method: "lesson.propose", params: { ...base, cli: "codex" } });
  });

  it("session.turn_defaults: model ids and reviewers mapped like session.prompt (picker ids such as claude-haiku@cli, T-015)", () => {
    const base = { session_id: "s", effort: "medium", auto_review: "every" };
    expect(routeRpc("session.turn_defaults", { ...base, cli: "claude", model: "claude-haiku@cli", reviewers: [{ cli: "claude", model: "claude-opus@cli" }, { cli: "claude", model: "default" }, { cli: "codex", model: "gpt-a" }] }, true)).toEqual({
      to: "core",
      method: "session.turn_defaults",
      params: { ...base, cli: "claude", model: "haiku", reviewers: [{ cli: "claude", model: "opus" }, { cli: "codex", model: "gpt-a" }] },
    });
    expect(routeRpc("session.turn_defaults", { ...base, cli: "claude", model: "auto" }, true)).toEqual({ to: "core", method: "session.turn_defaults", params: { ...base, cli: "claude", model: "" } });
    expect(routeRpc("session.turn_defaults", { ...base, cli: "codex", model: "gpt-a" }, true)).toEqual({ to: "core", method: "session.turn_defaults", params: { ...base, cli: "codex", model: "gpt-a" } });
  });

  it("session.prompt: the chat's model per turn, Claude ids mapped, Codex / agy ids as is (T-132)", () => {
    const base = { session_id: "s", text: "x", effort: "high" };
    expect(routeRpc("session.prompt", { ...base, cli: "claude", model: "claude-opus@cli" }, true)).toEqual({ to: "core", method: "session.prompt", params: { ...base, cli: "claude", model: "opus" } });
    expect(routeRpc("session.prompt", { ...base, model: "auto" }, true)).toEqual({ to: "core", method: "session.prompt", params: { ...base, model: "" } });
    expect(routeRpc("session.prompt", { ...base, cli: "codex", model: "gpt-a" }, true)).toEqual({ to: "core", method: "session.prompt", params: { ...base, cli: "codex", model: "gpt-a" } });
    expect(routeRpc("session.prompt", { ...base, cli: "agy", model: "auto" }, true)).toEqual({ to: "core", method: "session.prompt", params: { ...base, cli: "agy", model: "" } });
    // No model field: passed through untouched.
    expect(routeRpc("session.prompt", base, true)).toEqual({ to: "core", method: "session.prompt", params: base });
  });

  it("session.prompt: reviewers' Claude model ids mapped, a Claude reviewer without a model dropped (T-133)", () => {
    const base = { session_id: "s", text: "x" };
    const reviewers = [
      { cli: "claude", model: "claude-opus@cli", effort: "high" },
      { cli: "claude", model: "auto" },
      { cli: "codex", model: "gpt-5.5" },
    ];
    expect(routeRpc("session.prompt", { ...base, reviewers }, true)).toEqual({
      to: "core",
      method: "session.prompt",
      params: { ...base, reviewers: [{ cli: "claude", model: "opus", effort: "high" }, { cli: "codex", model: "gpt-5.5" }] },
    });
  });

  it("refuses the removed Engine methods", () => {
    for (const m of ["eval.start", "providers.status", "auto.set_config", "sandbox.status", "proc.list", "cost.summary", "diff.reject", "repo_config.approve"]) {
      expect(routeRpc(m, {}, true)).toEqual({ to: "error", message: `${m} is not available` });
    }
  });
});

describe("role.set (T-413)", () => {
  const sent = (pick: unknown) => routeRpc("role.set", { role: "review", pick }, true);
  it("sends the model as the AI takes it, and null as it is", () => {
    expect(sent({ cli: "claude", model: "claude-opus@cli", effort: "high" })).toEqual({ to: "core", method: "role.set", params: { role: "review", pick: { cli: "claude", model: "opus", effort: "high" } } });
    expect(sent({ cli: "codex", model: "gpt-x" })).toMatchObject({ params: { pick: { cli: "codex", model: "gpt-x" } } });
    expect(sent({ cli: "claude" })).toEqual({ to: "core", method: "role.set", params: { role: "review", pick: { cli: "claude" } } });
    expect(sent({ cli: "claude", model: "claude-opus@cli", auto: true })).toMatchObject({ params: { pick: { cli: "claude", model: "opus", auto: true } } });
    expect(sent(null)).toEqual({ to: "core", method: "role.set", params: { role: "review", pick: null } });
  });
});

describe("toCoreModel", () => {
  it("maps saved picker ids to Claude aliases and keeps Claude's own ids", () => {
    expect(toCoreModel("claude-sonnet@api")).toBe("sonnet");
    expect(toCoreModel("claude-haiku")).toBe("haiku");
    expect(toCoreModel("sonnet[1m]")).toBe("sonnet[1m]");
    expect(toCoreModel("claude-opus-5-5")).toBe("claude-opus-5-5");
    expect(toCoreModel("default")).toBeUndefined();
    expect(toCoreModel("auto")).toBeUndefined();
    expect(toCoreModel("openai/gpt-x")).toBeUndefined();
  });
});
