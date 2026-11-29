import { getSessionMessages, listSessions } from "@anthropic-ai/claude-agent-sdk";
import { RpcServer } from "./api/jsonrpc.js";
import { ClaudeBackend } from "./backends/claude/index.js";
import { AuditLog } from "./store/audit.js";
import { EventLog } from "./store/eventLog.js";
import { RepoApprovals } from "./repoConfig/review.js";
import { VerifyApprovals } from "./verify/verify.js";
import { SessionManager, type SessionManagerOptions } from "./sessions/manager.js";
import { coreDataDir, silenceHome } from "./sessions/personal.js";

export const CORE_VERSION = "0.1.0";

export interface CoreOptions {
  /** Where the host runs, for diagnostics: "electron-utility", "node", "test". */
  host: string;
  /** Event log and audit directory (default `coreDataDir()`). */
  dataDir?: string;
  /** `~/.silence` (default `silenceHome()`). */
  home?: string;
  /** Overrides for tests: backends, external session listing, snapshots, ids. */
  sessions?: Partial<Omit<SessionManagerOptions, "log" | "audit" | "home" | "approvals" | "verifyApprovals">>;
}

export interface Core {
  server: RpcServer;
  sessions: SessionManager;
}

/**
 * Build the core RPC server. Methods are added here as each roadmap step lands
 * (risk, log, sessions, backends). The core never imports Electron.
 */
export function createCore(opts: CoreOptions): RpcServer {
  return createCoreWithSessions(opts).server;
}

export function createCoreWithSessions(opts: CoreOptions): Core {
  const startedAt = Date.now();
  const server = new RpcServer();
  const dataDir = opts.dataDir ?? coreDataDir();
  const sessions = new SessionManager({
    backends: opts.sessions?.backends ?? { claude: new ClaudeBackend() },
    listExternal: opts.sessions?.listExternal ?? ((o) => listSessions(o)),
    externalMessages: opts.sessions?.externalMessages ?? (async (id, dir) => (await getSessionMessages(id, dir ? { dir } : {})) as never),
    log: new EventLog(dataDir),
    audit: new AuditLog(dataDir),
    home: opts.home ?? silenceHome(),
    approvals: new RepoApprovals(dataDir),
    verifyApprovals: new VerifyApprovals(dataDir),
    ...(opts.sessions?.snapshot ? { snapshot: opts.sessions.snapshot } : {}),
    ...(opts.sessions?.newId ? { newId: opts.sessions.newId } : {}),
    ...(opts.sessions?.oneShot ? { oneShot: opts.sessions.oneShot } : {}),
    ...(opts.sessions?.worktreeBase ? { worktreeBase: opts.sessions.worktreeBase } : {}),
    ...(opts.sessions?.maxConcurrent ? { maxConcurrent: opts.sessions.maxConcurrent } : {}),
  });
  server.register("core.ping", () => "pong");
  server.register("core.info", () => ({
    version: CORE_VERSION,
    host: opts.host,
    node: process.versions.node,
    electron: process.versions.electron ?? null,
    platform: process.platform,
    pid: process.pid,
    uptimeMs: Date.now() - startedAt,
    dataDir,
    methods: server.methods(),
  }));
  server.register("session.create", (p, ctx) => sessions.create(p, ctx));
  server.register("session.prompt", (p, ctx) => sessions.prompt(p, ctx));
  server.register("session.abort", (p) => sessions.abort(p));
  server.register("session.permission", (p) => sessions.permission(p));
  server.register("session.answer", (p) => sessions.answer(p));
  server.register("session.set_mode", (p) => sessions.setMode(p));
  server.register("session.set_model", (p) => sessions.setModel(p));
  server.register("session.set_permission", (p) => sessions.setPermission(p));
  server.register("session.close", (p) => sessions.close(p));
  server.register("session.list", (p) => sessions.list(p));
  server.register("repo_config.review", (p) => sessions.reviewRepoConfig(p));
  server.register("repo_config.approve", (p) => sessions.approveRepoConfig(p));
  server.register("profile.status", (p) => sessions.profileStatus(p));
  server.register("permissions.rules", (p) => sessions.listRules(p));
  server.register("lesson.propose", (p) => sessions.lessonPropose(p));
  server.register("metrics.summary", (p) => sessions.metricsSummary(p));
  server.register("worktree.status", (p) => sessions.worktreeStatus(p));
  server.register("worktree.merge", (p) => sessions.worktreeMerge(p));
  server.register("worktree.discard", (p) => sessions.worktreeDiscard(p));
  server.register("core.set_limit", (p) => sessions.setLimit(p));
  server.register("session.external", (p) => sessions.externalSessions(p));
  server.register("session.external_messages", (p) => sessions.externalMessages(p));
  server.register("lesson.apply", (p) => sessions.lessonApply(p));
  return { server, sessions };
}
