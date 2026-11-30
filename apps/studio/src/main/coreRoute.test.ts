import { describe, expect, it } from "vitest";
import { idList, routeRpc, toCoreModel } from "./coreRoute";

const ids = new Set(["core-1"]);

describe("routeRpc", () => {
  it("sends everything to the Engine while the core is off", () => {
    expect(routeRpc("session.create", { workspace: "D:/w" }, false, ids)).toEqual({ to: "engine" });
    expect(routeRpc("session.prompt", { session_id: "core-1", text: "x" }, false, ids)).toEqual({ to: "engine" });
  });

  it("creates chat sessions on the core with the permission mode (the core reads legacy names)", () => {
    expect(routeRpc("session.create", { workspace: "D:/w", model: "claude-opus@cli", mode: "plan", permission: "balanced" }, true, ids)).toEqual({
      to: "core",
      method: "session.create",
      params: { workspace: "D:/w", mode: "plan", model: "opus", permission: "balanced" },
    });
    expect(routeRpc("session.create", { workspace: "D:/w", model: "auto" }, true, ids)).toEqual({ to: "core", method: "session.create", params: { workspace: "D:/w" } });
  });

  it("forwards turn methods of core sessions and keeps other sessions on the Engine", () => {
    const perm = { session_id: "core-1", request_id: "r", allow: true };
    expect(routeRpc("session.permission", perm, true, ids)).toEqual({ to: "core", method: "session.permission", params: perm });
    expect(routeRpc("session.set_model", { session_id: "core-1", model: "gpt-x" }, true, ids)).toEqual({ to: "core", method: "session.set_model", params: { session_id: "core-1", model: "" } });
    expect(routeRpc("session.prompt", { session_id: "old-engine", text: "x" }, true, ids)).toEqual({ to: "engine" });
    expect(routeRpc("models.list", {}, true, ids)).toEqual({ to: "engine" });
  });

  it("answers Engine-only settings locally and refuses what the core cannot do yet", () => {
    expect(routeRpc("session.set_effort", { session_id: "core-1", effort: "high" }, true, ids)).toEqual({ to: "local", result: {} });
  });
});

describe("rewind and fork (T-032.3)", () => {
  it("go to the core for core chats, to the Engine for the others", () => {
    for (const m of ["session.rewind", "session.fork"]) {
      const p = { session_id: "core-1", keep_user_turns: 1, text: "two", restore_files: true };
      expect(routeRpc(m, p, true, ids)).toEqual({ to: "core", method: m, params: p });
      expect(routeRpc(m, { session_id: "old-engine", keep_user_turns: 1 }, true, ids)).toEqual({ to: "engine" });
      expect(routeRpc(m, p, false, ids)).toEqual({ to: "engine" });
    }
  });
});

describe("session.context (T-032.4)", () => {
  it("goes to the core for core chats, to the Engine for the others", () => {
    const p = { session_id: "core-1", mode: "agent", model: "sonnet" };
    expect(routeRpc("session.context", p, true, ids)).toEqual({ to: "core", method: "session.context", params: p });
    expect(routeRpc("session.context", { session_id: "old-engine" }, true, ids)).toEqual({ to: "engine" });
  });
});

describe("files, terminal and data folder (2.1b)", () => {
  it("go to the core when it runs, and to the Engine otherwise", () => {
    for (const m of ["fs.tree", "fs.list", "fs.read", "fs.read_image"]) {
      const p = { workspace: "D:/w", path: "a.txt" };
      expect(routeRpc(m, p, true, ids)).toEqual({ to: "core", method: m, params: p });
      expect(routeRpc(m, p, false, ids)).toEqual({ to: "engine" });
    }
    expect(routeRpc("engine.data_dir", undefined, true, ids)).toEqual({ to: "core", method: "core.data_dir", params: {} });
    expect(routeRpc("engine.data_dir", undefined, false, ids)).toEqual({ to: "engine" });
  });

  it("send a core chat's terminal to the core and an Engine chat's to the Engine", () => {
    const start = { session_id: "core-1", cols: 100, rows: 16 };
    expect(routeRpc("terminal.start", start, true, ids)).toEqual({ to: "core", method: "terminal.start", params: start });
    expect(routeRpc("terminal.write", { session_id: "core-1", data: "x" }, true, ids)).toEqual({ to: "core", method: "terminal.write", params: { session_id: "core-1", data: "x" } });
    expect(routeRpc("terminal.start", { session_id: "old-engine" }, true, ids)).toEqual({ to: "engine" });
    expect(routeRpc("terminal.write", { session_id: "core-1", data: "x" }, false, ids)).toEqual({ to: "engine" });
  });

  it("keep a running shell only on the core, and resize only core chats (T-080, T-081)", () => {
    const keep = { session_id: "old-run", if_missing: true };
    expect(routeRpc("terminal.start", keep, true, ids)).toEqual({ to: "core", method: "terminal.start", params: keep });
    expect(routeRpc("terminal.start", keep, false, ids)).toEqual({ to: "local", result: { ok: true, started: false } });
    const size = { session_id: "core-1", cols: 120, rows: 30 };
    expect(routeRpc("terminal.resize", size, true, ids)).toEqual({ to: "core", method: "terminal.resize", params: size });
    expect(routeRpc("terminal.resize", { ...size, session_id: "old-engine" }, true, ids)).toEqual({ to: "local", result: { ok: true } });
    expect(routeRpc("terminal.resize", size, false, ids)).toEqual({ to: "local", result: { ok: true } });
  });
});

describe("permission modes", () => {
  it("passes the mode to the core and maps it for the Rust Engine", () => {
    expect(routeRpc("session.create", { workspace: "D:/w", permission: "accept_edits" }, true, ids)).toMatchObject({ to: "core", params: { permission: "accept_edits" } });
    expect(routeRpc("session.create", { workspace: "D:/w", permission: "manual" }, false, ids)).toEqual({ to: "engine", params: { workspace: "D:/w", permission: "ask" } });
    expect(routeRpc("session.set_permission", { session_id: "old", permission: "bypass" }, true, ids)).toEqual({ to: "engine", params: { session_id: "old", permission: "balanced" } });
    expect(routeRpc("session.set_permission", { session_id: "core-1", permission: "bypass" }, true, ids)).toEqual({ to: "core", method: "session.set_permission", params: { session_id: "core-1", permission: "bypass" } });
    expect(routeRpc("fs.tree", { workspace: "D:/w" }, false, ids)).toEqual({ to: "engine" });
  });

  it("answers core.status and permissions.rules without the Engine", () => {
    expect(routeRpc("core.status", {}, true, ids)).toEqual({ to: "local", result: { running: true } });
    expect(routeRpc("core.status", {}, false, ids)).toEqual({ to: "local", result: { running: false } });
    expect(routeRpc("permissions.rules", { workspace: "D:/w" }, false, ids)).toEqual({ to: "local", result: { available: false } });
  });
});

describe("parallel sessions", () => {
  it("pass the worktree switch, route worktree.* of core sessions and the limit", () => {
    expect(routeRpc("session.create", { workspace: "D:/w", worktree: "on" }, true, ids)).toMatchObject({ to: "core", params: { worktree: "on" } });
    expect(routeRpc("worktree.merge", { session_id: "core-1" }, true, ids)).toEqual({ to: "core", method: "worktree.merge", params: { session_id: "core-1" } });
    expect(routeRpc("core.set_limit", { max: 2 }, false, ids)).toEqual({ to: "local", result: {} });
    expect(routeRpc("core.set_limit", { max: 2 }, true, ids)).toEqual({ to: "core", method: "core.set_limit", params: { max: 2 } });
  });
});

describe("metrics and outside sessions", () => {
  it("go to the core; without it they answer unavailable", () => {
    expect(routeRpc("metrics.summary", { days: 7 }, true, ids)).toEqual({ to: "core", method: "metrics.summary", params: { days: 7 } });
    expect(routeRpc("session.external", {}, false, ids)).toEqual({ to: "local", result: { available: false } });
    expect(routeRpc("session.create", { workspace: "D:/w", resume_backend_session: "abc" }, true, ids)).toMatchObject({ to: "core", params: { resume_backend_session: "abc" } });
  });
});

describe("lessons", () => {
  it("go to the core, and fail clearly without it", () => {
    expect(routeRpc("lesson.propose", { text: "x" }, true, ids)).toEqual({ to: "core", method: "lesson.propose", params: { text: "x" } });
    expect(routeRpc("lesson.apply", { lesson_id: "l" }, false, ids)).toMatchObject({ to: "error", message: expect.stringContaining("SILENCE_CORE=1") });
  });
});

describe("profile.status", () => {
  it("goes to the core, or answers that it is unavailable when the core is off", () => {
    expect(routeRpc("profile.status", { workspace: "D:/w" }, true, ids)).toEqual({ to: "core", method: "profile.status", params: { workspace: "D:/w" } });
    expect(routeRpc("profile.status", { workspace: "D:/w" }, false, ids)).toEqual({ to: "local", result: { available: false } });
  });
});

describe("toCoreModel", () => {
  it("maps catalog ids to Claude Code aliases and drops other vendors", () => {
    expect(toCoreModel("claude-sonnet")).toBe("sonnet");
    expect(toCoreModel("claude-haiku@api")).toBe("haiku");
    expect(toCoreModel("claude-opus-5-5")).toBe("claude-opus-5-5");
    expect(toCoreModel("anthropic/claude-opus-5.5")).toBeUndefined();
    expect(toCoreModel("auto")).toBeUndefined();
    expect(toCoreModel(undefined)).toBeUndefined();
  });
});

describe("chat list, titles and renames (T-032.1)", () => {
  it("read Claude's sessions on the core; the Engine keeps its own while the core is off", () => {
    expect(routeRpc("session.list", {}, true, ids)).toEqual({ to: "core", method: "session.list", params: {} });
    expect(routeRpc("session.list", {}, false, ids)).toEqual({ to: "engine" });
    const title = { session_id: "core-1", user_text: "hi", reply_text: "hello" };
    expect(routeRpc("chat.title", title, true, ids)).toEqual({ to: "core", method: "session.title", params: { session_id: "core-1" } });
    expect(routeRpc("chat.title", { ...title, session_id: "old-engine" }, true, ids)).toEqual({ to: "engine" });
    expect(routeRpc("chat.title", title, false, ids)).toEqual({ to: "engine" });
  });

  it("rename on the core whenever it runs (a chat of an earlier run too) and answer locally without it", () => {
    const p = { session_id: "core-1", title: "Tên mới" };
    expect(routeRpc("session.rename", p, true, ids)).toEqual({ to: "core", method: "session.rename", params: p });
    // Not created in this run (app restarted, or an Engine chat): the core reads its event log.
    const earlier = { ...p, session_id: "earlier-run" };
    expect(routeRpc("session.rename", earlier, true, ids)).toEqual({ to: "core", method: "session.rename", params: earlier });
    expect(routeRpc("session.rename", p, false, ids)).toEqual({ to: "local", result: { ok: true, synced: false } });
  });

  it("reopen_session_id reaches the core, and is dropped before the Engine", () => {
    const p = { workspace: "D:/w", permission: "auto", reopen_session_id: "core-7" };
    expect(routeRpc("session.create", p, true, ids)).toMatchObject({ to: "core", method: "session.create", params: { workspace: "D:/w", reopen_session_id: "core-7" } });
    expect(routeRpc("session.create", p, false, ids)).toEqual({ to: "engine", params: { workspace: "D:/w", permission: "balanced" } });
    expect(routeRpc("session.create", { workspace: "D:/w", reopen_session_id: "x" }, false, ids)).toEqual({ to: "engine", params: { workspace: "D:/w" } });
  });
});

describe("archive, delete and prune (T-032.5)", () => {
  it("delete and prune go to the core for every id (earlier runs too); the Engine keeps them while the core is off", () => {
    const del = { session_ids: ["core-1", "earlier-run", "e-2"] };
    expect(routeRpc("session.delete", del, true, ids)).toEqual({ to: "core", method: "session.delete", params: del });
    expect(routeRpc("session.delete", del, false, ids)).toEqual({ to: "engine" });
    const prune = { older_than_days: 30, keep: ["core-1"] };
    expect(routeRpc("session.prune", prune, true, ids)).toEqual({ to: "core", method: "session.prune", params: prune });
    expect(routeRpc("session.prune", prune, false, ids)).toEqual({ to: "engine" });
  });

  it("archive on the core whenever it runs and answer locally without it", () => {
    const p = { session_id: "earlier-run", archived: true };
    expect(routeRpc("session.archive", p, true, ids)).toEqual({ to: "core", method: "session.archive", params: p });
    expect(routeRpc("session.archive", p, false, ids)).toEqual({ to: "local", result: { ok: true, synced: false } });
  });

  it("no chat command of a core session falls into 'not available on core sessions yet' (T-032)", () => {
    const sid = { session_id: "core-1" };
    for (const m of ["session.list", "session.context", "session.rewind", "session.fork", "session.delete", "session.prune", "session.rename", "session.archive"]) {
      expect(routeRpc(m, sid, true, ids).to, m).toBe("core");
    }
  });

  it("idList reads the id lists of a delete result", () => {
    const out = { deleted: ["a", 3], unknown: ["e-2"] };
    expect(idList(out, "deleted")).toEqual(["a"]);
    expect(idList(out, "unknown")).toEqual(["e-2"]);
    expect(idList(out, "failed")).toEqual([]);
    expect(idList(null, "deleted")).toEqual([]);
  });
});
