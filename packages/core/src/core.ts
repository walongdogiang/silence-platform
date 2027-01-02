import { basename, dirname, join } from "node:path";
import { archiveSession, deleteSession, getSessionInfo, getSessionMessages, listSessions, renameSession, unarchiveSession } from "@anthropic-ai/claude-agent-sdk";
import { type CallContext, RpcServer } from "./api/jsonrpc.js";
import { type Backend, LoginNeeded } from "./backends/types.js";
import { ClaudeBackend } from "./backends/claude/index.js";
import { CodexBackend, defaultSpawn as codexSpawn } from "./backends/codex/index.js";
import { AgyBackend, defaultSpawn as agySpawn } from "./backends/agy/index.js";
import { AddedAis, AiError, type AddedAisOptions } from "./ais/added.js";
import { AuditLog } from "./store/audit.js";
import { EventLog } from "./store/eventLog.js";
import { ChatLog } from "./store/chatLog.js";
import { ChatSearch, searchParams } from "./store/chatSearch.js";
import { RepoApprovals } from "./repoConfig/review.js";
import { VerifyApprovals } from "./verify/verify.js";
import { SessionManager, type SessionManagerOptions } from "./sessions/manager.js";
import { type PhoneCall, phoneOut } from "./sessions/turnLine.js";
import { coreDataDir, silenceHome } from "./sessions/personal.js";
import { RpcFailure, ErrorCodes } from "./api/jsonrpc.js";
import * as wsFs from "./fs/workspaceFs.js";
import { WorkspaceWatcher } from "./fs/watch.js";
import { judgeRun, runnable } from "./terminal/runRisk.js";
import { type Run, Runs, type RunResult } from "./terminal/runs.js";
import { nodePtySpawn, samePath, Terminals, type SpawnPty } from "./terminal/terminals.js";
import { REMOTE_ALLOW, RemoteServer } from "./api/remote.js";
import type { Tailscale } from "./api/tailscale.js";
import { parsePrInput, PrWatch, readGithubRepos, type GhRun, type PrAttachResult, type PrDetachResult } from "./github/prs.js";
import { AccountStore, Vault } from "./accounts/vault.js";
import { CliGate, gatedBackend, type GateTimings } from "./accounts/gate.js";
import { ClaudeSlot, CodexSlot, defaultSlots, type CredentialSlot } from "./accounts/slots.js";
import { tellAccounts } from "./accounts/accountInfo.js";
import { AccountError, Accounts, SHARED } from "./accounts/accounts.js";
import { mostLeft } from "./sessions/limitTable.js";
import { retry } from "./store/retry.js";
import { tryAgy } from "./accounts/tryAccount.js";
import { SignedOut } from "./accounts/signedOut.js";
import { CHECK, checkAnswers, oneCheck, VerifyMarks, verifyTerminal } from "./accounts/verify.js";
import { McpServers } from "./mcp/servers.js";
import { McpError, type McpServerInput } from "./mcp/types.js";
import { killTree } from "./browser/electron.js";
import type { LoginSpawn } from "./accounts/login.js";
import type { Effort } from "./backends/types.js";
import { JobRefused, Jobs, type JobsOptions, type StillIn } from "./jobs/runner.js";
import { phoneCheck, phoneDiff, phoneError, phoneJob, phonePlan, phonePush, phoneSummary, phoneText, staysHere } from "./jobs/phone.js";
import { isJobCli, JOB_CLIS, type JobCli } from "./jobs/ai.js";
import type { JobRecord, JobState } from "./jobs/types.js";
import { phoneChat, phoneFailure, phoneHistory, phoneStates } from "./sessions/phone.js";
import { isRole, parsePick, type RolePick, ROLES } from "./delegate/roles.js";
import { inCheckoutOf, inProject, PhoneSettings, type PhoneProject } from "./phone/settings.js";
import { Push, type PushOptions } from "./push/push.js";
import { stopAll } from "./stopAll.js";

/** The longest the list of AIs waits, for a phone, to hear which ones are signed out. */
const PHONE_WAIT_MS = 5_000;

export const CORE_VERSION = "0.1.0";

export interface CoreOptions {
  /** Where the host runs, for diagnostics: "electron-utility", "node", "test". */
  host: string;
  /** Event log and audit directory (default `coreDataDir()`). */
  dataDir?: string;
  /** `~/.silence` (default `silenceHome()`). */
  home?: string;
  /** Overrides for tests: backends, external session listing, snapshots, ids. */
  sessions?: Partial<Omit<SessionManagerOptions, "log" | "audit" | "home" | "approvals" | "verifyApprovals" | "onClosed">>;
  /** Pty for the terminal pane (tests); default node-pty. */
  spawnPty?: SpawnPty;
  /** Ends a command run from a card and what it started (tests). */
  killRun?: (pid: number) => Promise<void>;
  /**
   * Remote clients over WebSocket (T-014). Default: started from `remote.json` only in the real Studio core
   * (`host === "electron-utility"`), so tests and fake-AI runs never open a port. `{ port }` starts it (tests: 0).
   */
  remote?: false | { port?: number; heartbeatMs?: number; netTimes?: { soonMs?: number; laterMs?: number; patienceMs?: number } };
  /** Tailscale for the phone (T-345). Only the user's own Studio passes the real one (`host/utility.ts`); none by default. */
  tailscale?: Tailscale;
  /** Folder of the phone web app the remote port serves (T-015.2); Studio passes `SILENCE_REMOTE_WEB`. */
  remoteWebDir?: string;
  /** `gh` for the PR book (T-101); tests pass a fake so no test calls GitHub. */
  gh?: GhRun;
  /** Port of the remote channel when `remote` is not given (e2e runs next to a real Studio: `SILENCE_REMOTE_PORT`). */
  remotePort?: number;
  /** Key holder of the saved accounts (T-227); Studio's host sets the key it gets from Studio main. */
  vault?: Vault;
  /** Tests: the process of an added AI, and short times for its check (T-367.6). */
  ais?: Pick<AddedAisOptions, "start" | "acp" | "times">;
  /** Tests: login slots, login command, gate timings of the saved accounts (T-227). */
  accounts?: { slots?: Record<string, CredentialSlot>; loginSpawn?: LoginSpawn; gate?: GateTimings; killTree?: (pid: number) => Promise<void>; /** What a fake agy says to an account that has to be verified. */ agySays?: () => string; /** AIs to ask who is signed in although they are fakes. */ looks?: string[] };
  /** Tests: the fake sandbox of away jobs (T-280.3). Without it only the real Studio core uses the installed one. */
  jobs?: Partial<Pick<JobsOptions, "sandbox" | "tools" | "port" | "queryFn" | "codexTalk" | "agyTalk" | "clock" | "github">>;
  /** Tests: stands in for the push services of Apple and Google (T-280.10). */
  sendPush?: PushOptions["send"];
  /** Tests: how long a chat waits before the phone is told (T-327.4). */
  tellPhoneMs?: number;
}

export interface Core {
  server: RpcServer;
  sessions: SessionManager;
  accounts: Accounts;
  mcp: McpServers;
  ais: AddedAis;
  prs: PrWatch;
  remote: RemoteServer;
  jobs: Jobs;
  push: Push;
  /** Commands run from cards (T-394). */
  runs: Runs;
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
  const terminals = new Terminals(opts.spawnPty);
  const runs = new Runs(opts.spawnPty ?? nodePtySpawn, opts.killRun);
  const audit = new AuditLog(dataDir);
  // PRs the chats opened (T-101). Tests never reach GitHub: without an injected `gh` only the Studio core reads.
  const prs = new PrWatch({
    file: join(dataDir, "prs.json"),
    ...(opts.gh ? { gh: opts.gh } : opts.host === "electron-utility" ? {} : { gh: async () => Promise.reject(new Error("gh is off outside Studio")) }),
  });
  // Every Codex and agy process passes through its CLI's gate, so an account switch can wait until none runs (T-227).
  const codexGate = new CliGate(opts.accounts?.gate, opts.accounts?.killTree);
  const agyGate = new CliGate(opts.accounts?.gate, opts.accounts?.killTree);
  // Claude's processes hold no login file that a switch would replace: only its calls wait (T-227.3).
  const claudeGate = new CliGate(opts.accounts?.gate, opts.accounts?.killTree);
  const vault = opts.vault ?? new Vault();
  const store = new AccountStore(dataDir, vault);
  const slots = opts.accounts?.slots ?? defaultSlots(dataDir);
  const claudeSlot = slots.claude instanceof ClaudeSlot ? slots.claude : undefined;
  const codexSlot = slots.codex instanceof CodexSlot ? slots.codex : undefined;
  /** The folder of the account a chat chose (T-418.2): null = the terminal's login, undefined = none chosen. Never another one in its place. */
  const folderOf = async (cli: string, id: string | undefined): Promise<string | null | undefined> => {
    if (id === undefined) return undefined;
    if (id === SHARED) return null;
    let folder: string | undefined;
    await retry(async () => void (folder = (await store.list(cli)).find((e) => e.id === id)?.folder)).catch(() => {
      throw new LoginNeeded("the list of accounts cannot be read", "the list of saved accounts cannot be read now: send again in a moment");
    });
    if (!folder || sessions.accounts.isLeaving(cli, id)) throw new LoginNeeded("the account of this chat was removed", "the account of this chat was removed: choose another one for it");
    return folder;
  };
  const claudeAccount = async (id?: string) => {
    const home = await claudeSlot?.home(await folderOf("claude", id));
    return { ...(home ? { home } : {}), added: home !== undefined || (await store.everHad("claude").catch(() => false)) };
  };
  const rawBackends = opts.sessions?.backends ?? { claude: new ClaudeBackend({ account: claudeAccount }), codex: new CodexBackend({ spawnFn: codexGate.wrapSpawn(codexSpawn), ...(codexSlot ? { account: async (id?: string) => codexSlot.account(await folderOf("codex", id)) } : {}) }), agy: new AgyBackend({ dataDir: join(dataDir, "agy"), spawnFn: agyGate.wrapSpawn(agySpawn) }) };
  // Accounts Google wants verified (T-417). Every chat opens agy anew then, and again when that is done: a process keeps the login it read.
  const marks: VerifyMarks = new VerifyMarks({
    changed: () => void tellAis().catch(() => undefined),
    marked: (cli, waits) => {
      sessions.outdate(cli);
      tellOfAccount(waits);
    },
  });
  /** AIs without a login (T-437.2). */
  const signedOut: SignedOut = new SignedOut({
    clis: Object.keys(slots),
    ask: async (cli, fresh) => (askWho || opts.accounts?.looks?.includes(cli) ? accounts.signedOut(cli, fresh) : false),
    changed: () => void tellAis().catch(() => undefined),
  });
  const backends: Record<string, Backend> = { ...rawBackends, ...(rawBackends.claude ? { claude: gatedBackend(rawBackends.claude, claudeGate) } : {}), ...(rawBackends.codex ? { codex: gatedBackend(rawBackends.codex, codexGate) } : {}), ...(rawBackends.agy ? { agy: gatedBackend(rawBackends.agy, agyGate, marks) } : {}) };
  // AIs the user added (T-367.6): those that may be used are put among the backends.
  const added = new AddedAis({
    dataDir,
    audit,
    backends,
    busy: (id) => sessions.cliBusy(id) > 0,
    close: (id) => sessions.closeCli(id),
    changed: () => void tellAis().catch(() => undefined),
    replaced: (id) => sessions.outdate(id),
    ...opts.ais,
  });
  // Shared MCP servers (T-379): their keys stay in here.
  const mcp = new McpServers({ dataDir, vault, audit: (kind, detail) => void audit.append({ session: "", kind, detail }).catch(() => undefined) });
  const sessions: SessionManager = new SessionManager({
    codexSkills: () => [...(codexSlot?.skills ?? [])],
    accountNow: (cli, id) => accounts.runsAs(cli, id, askWho),
    accountsTold: (cli, id) => tellAccounts({ accounts, backends, limits: sessions.limits, ask: askWho, verify: (c) => marks.get(c) !== undefined }, { cli, id }),
    backends,
    accountsOf: Object.keys(slots),
    added,
    mcp,
    listExternal: opts.sessions?.listExternal ?? ((o) => listSessions(o)),
    sessionInfo: opts.sessions?.sessionInfo ?? ((id, dir) => getSessionInfo(id, dir ? { dir } : {})),
    renameBackend: opts.sessions?.renameBackend ?? ((id, title, dir) => renameSession(id, title, dir ? { dir } : {})),
    // No folder: the SDK searches every project (a chat's worktree may be gone already).
    deleteBackend: opts.sessions?.deleteBackend ?? ((id) => deleteSession(id)),
    archiveBackend: opts.sessions?.archiveBackend ?? ((id, archived) => (archived ? archiveSession(id) : unarchiveSession(id))),
    ...(opts.sessions?.titleRetry ? { titleRetry: opts.sessions.titleRetry } : {}),
    externalMessages: opts.sessions?.externalMessages ?? (async (id, dir) => (await getSessionMessages(id, dir ? { dir } : {})) as never),
    log: new EventLog(dataDir),
    chats: new ChatLog(dataDir),
    audit,
    home: opts.home ?? silenceHome(),
    approvals: new RepoApprovals(dataDir),
    onClosed: (id) => {
      terminals.stop(id);
      return runs.close(id);
    },
    onWaiting: (still) => tellOfChat(still),
    phoneMayWrite: () => phone.chats(),
    verifyApprovals: new VerifyApprovals(dataDir),
    prs,
    ...(opts.sessions?.snapshot ? { snapshot: opts.sessions.snapshot } : {}),
    ...(opts.sessions?.newId ? { newId: opts.sessions.newId } : {}),
    ...(opts.sessions?.cutMs ? { cutMs: opts.sessions.cutMs } : {}),
    ...(opts.sessions?.limitClock ? { limitClock: opts.sessions.limitClock } : {}),
    ...(opts.sessions?.limitMarginMs !== undefined ? { limitMarginMs: opts.sessions.limitMarginMs } : {}),
    ...(opts.sessions?.oneShot ? { oneShot: opts.sessions.oneShot } : {}),
    // Only the real Studio core writes merge commit messages with a model; tests and fake-ai runs do not.
    aiCommitMessage: opts.sessions?.aiCommitMessage ?? opts.host === "electron-utility",
    ...(opts.sessions?.worktreeBase ? { worktreeBase: opts.sessions.worktreeBase } : {}),
    ...(opts.sessions?.claudeDir ? { claudeDir: opts.sessions.claudeDir } : {}),
    ...(opts.sessions?.maxConcurrent ? { maxConcurrent: opts.sessions.maxConcurrent } : {}),
    ...(opts.sessions?.turnDiff ? { turnDiff: opts.sessions.turnDiff } : {}),
    ...(opts.sessions?.browser ? { browser: opts.sessions.browser } : {}),
    ...(opts.sessions?.reviewTimeoutMs !== undefined ? { reviewTimeoutMs: opts.sessions.reviewTimeoutMs } : {}),
    ...(opts.sessions?.selfTimeoutMs !== undefined ? { selfTimeoutMs: opts.sessions.selfTimeoutMs } : {}),
    ...(opts.sessions?.reviewDailyLimit !== undefined ? { reviewDailyLimit: opts.sessions.reviewDailyLimit } : {}),
  });
  server.register("core.ping", () => "pong");
  // What the user lets the phone do (T-280.7); changed in Studio only.
  const phone = new PhoneSettings(dataDir);
  // A remote client (the phone) gets only the version and what it may do: not the data folder, pid or method list (T-015).
  server.register("core.info", async (_p, ctx) => (ctx.origin === "remote" ? { version: CORE_VERSION, chats: await phone.chats(), approve: await phone.approve() } : {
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
  // A remote client (T-014) only attaches to a chat running here: a chat only it watched would hide every
  // step from Studio, and its permission cards would wait for an answer the phone cannot give.
  /**
   * A chat call; what the phone hears when it fails is masked too. `call` is taken before anything else is done: whoever starts a turn
   * passes it on, so that the phone being thrown out, or "stop everything", since then counts (T-429).
   */
  const chatCall = async <T>(ctx: CallContext, fn: (call: PhoneCall) => T | Promise<T>): Promise<T> => {
    try {
      return await fn(sessions.phoneCall());
    } catch (e) {
      throw ctx.origin === "remote" ? phoneFailure(e) : e;
    }
  };
  server.register("session.create", async (p, ctx) => {
    return chatCall(ctx, async () => {
      if (ctx.origin !== "remote") {
        const res = await sessions.create(p, ctx);
        // The thread moves to a new chat when its old one cannot be reopened: its PRs follow it (T-101).
        const old = params(p).reopen_session_id;
        if (res.reopened === false && typeof old === "string" && old !== res.session_id) await prs.rename(old, res.session_id);
        return res;
      }
      const id = params(p).reopen_session_id;
      return sessions.whenSettled({ session_id: id }, async () => {
        // Only follows one that is open: a phone that connects again must not start an AI (T-327.5).
        if (!sessions.isLive(id)) throw new RpcFailure(ErrorCodes.NotAllowedRemotely, "this chat is not open in Studio", { code: "not_open" });
        const { session_id, reopened } = await sessions.create({ workspace: sessions.cwdOf(id), reopen_session_id: id }, ctx);
        return { session_id, reopened }; // the rest is about the user's folders
      });
    });
  });
  /** A chat has no sandbox: one that is not open, and a new one, only in a project the user allowed (T-327.5). */
  const mayUseFolder = async (folder: string): Promise<void> => {
    for (const x of await phone.projects()) if (await inCheckoutOf(x, folder)) return;
    throw notAllowed();
  };
  // A new chat with its first message (T-327.5). The phone names the project and the words; the core decides the rest.
  server.register("session.new", async (p, ctx) => {
    if (ctx.origin !== "remote") throw new RpcFailure(ErrorCodes.InvalidRequest, "for the phone: Studio uses session.create");
    return chatCall(ctx, async (call) => {
      await mayWrite();
      const x = await projectOf(p);
      const { text: words, images, request_id } = params(p);
      if (typeof request_id !== "string" || !/^[0-9a-f-]{8,64}$/.test(request_id)) throw new RpcFailure(ErrorCodes.InvalidParams, "request_id is required");
      if (typeof words !== "string" || (!words.trim() && !(Array.isArray(images) && images.length))) throw new RpcFailure(ErrorCodes.InvalidParams, "text is required");
      if (!(await inCheckoutOf(x, x.folder))) throw new RpcFailure(ErrorCodes.InvalidRequest, "the folder of this project is not there any more", { code: "folder_gone" });
      const { error, ...res } = await sessions.newFromPhone({ request_id, workspace: x.folder, text: words, images }, ctx, call, mayUseFolder);
      remoteAudit("session.new", res.session_id);
      if (!error) return res;
      const { message, data } = phoneFailure(error);
      return { ...res, message, ...(data ? { code: (data as { code: string }).code } : {}) };
    });
  });
  /** Writing in a chat, which has no sandbox around it, is a switch of its own. Looking and stopping are not behind it. */
  const mayWrite = async () => {
    if (!(await phone.chats())) throw new RpcFailure(ErrorCodes.NotAllowedRemotely, "messages from the phone to chats are off: turn them on in Studio, Settings, Phone", { code: "chats_off" });
  };
  server.register("session.prompt", async (p, ctx) => {
    return chatCall(ctx, async (call) => {
      const id = String(params(p).session_id);
      if (ctx.origin !== "remote") return sessions.limits.during(id, () => sessions.whenSettled(p, () => sessions.prompt(p, ctx)));
      await mayWrite();
      // Only the text and images: the AI, reviewers and model stay as Studio set them.
      const q = params(p);
      const res = await sessions.limits.during(id, () => sessions.promptFromPhone({ session_id: q.session_id, text: q.text, images: q.images, request_id: q.request_id, reply_to: q.reply_to }, ctx, call, mayUseFolder));
      remoteAudit("session.prompt", q.session_id, { ...(res.waiting ? { waiting: true } : {}), ...(q.reply_to ? { button: true } : {}) });
      return res;
    });
  });
  // Messages of the phone that wait for a turn to end (T-327.6). To send one that was held is writing; to take one away is like Stop.
  server.register("session.waiting_send", (p, ctx) =>
    chatCall(ctx, async (call) => {
      if (ctx.origin !== "remote") return sessions.limits.during(String(params(p).session_id), () => sessions.sendWaiting(p, ctx, call));
      await mayWrite();
      remoteAudit("session.waiting_send", params(p).session_id);
      return sessions.limits.during(String(params(p).session_id), () => sessions.sendWaiting(p, ctx, call, mayUseFolder));
    }),
  );
  server.register("session.waiting_remove", (p, ctx) =>
    chatCall(ctx, () => {
      if (ctx.origin === "remote") remoteAudit("session.waiting_remove", params(p).session_id);
      return sessions.removeWaiting(p);
    }),
  );
  // A chat that stopped at a usage limit does not go on by itself (T-415.1). Like Stop, the phone may always do it.
  server.register("session.limit_cancel", (p, ctx) => {
    const id = text(params(p).session_id, "session_id");
    if (ctx.origin === "remote") remoteAudit("session.limit_cancel", id);
    return { ok: sessions.limits.off(id) };
  });
  // It goes on with another AI, picked on the phone (T-415.5). Studio sends `session.prompt` with the AI instead.
  server.register("session.go_on_with", (p, ctx) =>
    chatCall(ctx, async (call) => {
      if (ctx.origin !== "remote") throw new RpcFailure(ErrorCodes.InvalidRequest, "for the phone: Studio uses session.prompt");
      await mayWrite();
      const { session_id, cli, request_id } = params(p);
      const id = text(session_id, "session_id");
      const ai = text(cli, "cli");
      if (typeof request_id !== "string" || !/^[0-9a-f-]{8,64}$/.test(request_id)) throw new RpcFailure(ErrorCodes.InvalidParams, "request_id is required");
      const usable = async () => (await sessions.aiList()).ais.some((a) => a.id === ai && a.installed) && !marks.get(ai) && !signedOut.has(ai);
      const res = await sessions.limits.during(id, () => sessions.goOnWith({ id, cli: ai, request: request_id }, ctx, call, mayUseFolder, usable));
      remoteAudit("session.go_on_with", id, { cli: ai });
      return res;
    }),
  );
  // Studio's page shows the AI the phone picked. Studio only.
  server.register("session.pick_taken", (p, ctx) => {
    localOnly(ctx);
    const { session_id, request } = params(p);
    sessions.picks.taken(text(session_id, "session_id"), text(request, "request"));
    return { ok: true };
  });
  // How much each AI has left (T-415.2); `fresh`: somebody looks, so an AI that can be asked is, and the answer comes as `ai.limits_changed`.
  const limitsNow = () => ({ limits: sessions.limits.table.all(), ...sessions.limits.table.byAccount() });
  const limitWatchers = new Set<(method: string, params?: unknown) => void>();
  sessions.limits.table.changed = () => {
    for (const w of limitWatchers) {
      try {
        w("ai.limits_changed", limitsNow());
      } catch {
        limitWatchers.delete(w);
      }
    }
  };
  server.register("ai.limits", (p, ctx) => {
    // The phone only reads what is known (T-415.5): it asks again itself, and starts no program.
    if (ctx.origin === "remote") return { limits: sessions.limits.table.all() };
    limitWatchers.add(ctx.notify);
    if (params(p ?? {}).fresh === true) sessions.limits.fresh(Object.keys(backends));
    return limitsNow();
  });
  // The switch in Settings, and what is said in such a chat. Studio only.
  server.register("core.set_auto_continue", (p, ctx) => {
    localOnly(ctx);
    const { on, say } = params(p);
    sessions.limits.setAuto(on !== false, typeof say === "string" ? say : undefined);
    return { ok: true };
  });
  server.register("session.abort", (p, ctx) => {
    if (ctx.origin === "remote") remoteAudit("session.abort", params(p).session_id);
    return sessions.abort(p);
  });
  // Before Studio deletes or archives a chat in the middle of something (T-351.5). The phone does neither.
  server.register("session.halt", (p, ctx) => {
    localOnly(ctx);
    return sessions.halt(p);
  });
  server.register("session.permission", (p, ctx) =>
    chatCall(ctx, async () => {
      if (ctx.origin !== "remote") return sessions.permission(p);
      const { session_id, request_id, decision, shown } = params(p);
      if (decision !== "allow_once" && decision !== "deny") throw new RpcFailure(ErrorCodes.InvalidParams, "decision: allow_once or deny");
      // Refusing a step is like stopping: no switch.
      if (decision === "allow_once" && !(await phone.approve())) throw new RpcFailure(ErrorCodes.NotAllowedRemotely, "steps cannot be allowed from the phone: turn it on in Studio, Settings, Phone", { code: "approve_off" });
      const res = sessions.permissionFromPhone({ session_id, request_id, decision, shown });
      if (res.ok) remoteAudit("session.permission", session_id, { request_id, decision });
      return res;
    }),
  );
  server.register("session.answer", async (p, ctx) => {
    return chatCall(ctx, async () => {
      if (ctx.origin === "remote") {
        await mayWrite();
        remoteAudit("session.answer", params(p).session_id);
      }
      return sessions.answer(p);
    });
  });
  // History + waiting questions for a client that attaches late (the phone, T-015). The phone also reads a chat that is
  // not open, in the projects it may use; that starts nothing (T-327.5).
  server.register("session.history", async (p, ctx) => {
    return chatCall(ctx, () =>
      sessions.whenSettled(p, async () => {
        if (ctx.origin !== "remote") return sessions.history(p, ctx);
        const id = params(p).session_id;
        await sessions.waiting.ready();
        if (sessions.isLive(id)) return phoneHistory(await sessions.history(p, ctx));
        await mayUseFolder(await sessions.closedFolder(id));
        return phoneHistory(await sessions.closedHistory(id));
      }),
    );
  });
  // What a turn did to one of its files (T-327.7). Whoever may read the chat may read this.
  server.register("session.turn_diff", (p, ctx) =>
    chatCall(ctx, () =>
      sessions.whenSettled(p, async () => {
        const phone = ctx.origin === "remote";
        const got = await sessions.turnDiff(p, phone ? mayUseFolder : undefined);
        if (!got) return { gone: true };
        if (phone && got !== "too_big" && staysHere(got.path)) return { secret_file: true };
        return got === "too_big" ? { too_big: true } : phone ? phoneDiff(got.diff, got) : { diff: got.diff };
      }),
    ),
  );
  // Which chat needs the user, runs or is over, without attaching to each (T-327.1): the phone asks every few seconds.
  server.register("session.states", async (_p, ctx) => {
    await sessions.waiting.ready();
    const res = sessions.states();
    return ctx.origin === "remote" ? phoneStates(res) : res;
  });
  // What Studio's picker / Settings show for a chat, for turns that send none (the phone). Studio only.
  server.register("session.turn_defaults", async (p, ctx) => {
    if (ctx.origin === "remote") throw new RpcFailure(ErrorCodes.NotAllowedRemotely, "local clients only");
    await sessions.picks.ready();
    const done = await sessions.whenSettled(p, () => sessions.turnDefaults(p));
    void tellAis().catch(() => undefined); // the AI of a new chat is part of the list
    return done;
  });
  // The AIs there are (T-367.2). A program that was installed or removed is noticed when somebody asks. The phone asks again itself.
  const aiWatchers = new Set<(method: string, params?: unknown) => void>();
  let aisTold = "";
  let telling: Promise<unknown> = Promise.resolve();
  /** One at a time: a slow look at the disk must not end after a newer one and tell the old list as news. */
  function tellAis(asking?: (method: string, params?: unknown) => void) {
    const next = telling.then(() => tellAisNow(asking));
    telling = next.catch(() => undefined);
    return next;
  }
  async function tellAisNow(asking?: (method: string, params?: unknown) => void) {
    // Commands and what a check found: for Studio alone.
    const mine = added.view();
    const known = await sessions.aiList();
    const list = { ...known, ais: known.ais.map((a) => (marks.get(a.id) ? { ...a, needsVerify: true as const } : a.installed && signedOut.has(a.id) ? { ...a, signedOut: true as const } : a)), ...(mine.length ? { added: mine } : {}) };
    const now = JSON.stringify(list);
    if (now !== aisTold) {
      aisTold = now;
      for (const w of aiWatchers) {
        if (w === asking) continue; // it has the answer
        try {
          w("ai.changed", list);
        } catch {
          aiWatchers.delete(w);
        }
      }
    }
    return list;
  }
  server.register("ai.list", async (_p, ctx) => {
    const looked = signedOut.unsure;
    const look = signedOut.lookAll();
    if (ctx.origin === "remote") {
      // A phone hears of no change: better a little late than what was so before.
      if (looked) await Promise.race([look, new Promise((r) => setTimeout(r, PHONE_WAIT_MS).unref())]);
      const { added: _a, ...list } = await tellAis();
      return list;
    }
    aiWatchers.add(ctx.notify);
    return tellAis(ctx.notify);
  });
  const aiCall = async <T>(ctx: CallContext, fn: () => Promise<T>): Promise<T> => {
    if (ctx.origin === "remote") throw new RpcFailure(ErrorCodes.NotAllowedRemotely, "local clients only");
    try {
      return await fn();
    } catch (e) {
      if (e instanceof AiError) throw new RpcFailure(ErrorCodes.InvalidRequest, e.message, { code: e.code });
      throw e;
    }
  };
  server.register("ai.add", (p, ctx) => aiCall(ctx, () => added.add({ name: params(p).name, command: params(p).command, args: params(p).args, replaces: params(p).replaces })));
  // Runs the AI, for minutes: only on the user's click.
  server.register("ai.check", (p, ctx) => aiCall(ctx, async () => {
    const id = text(params(p).id, "id");
    return added.check(id, (mode, step) => ctx.notify("ai.checking", { id, ...(mode === undefined ? {} : { mode }), step }));
  }));
  server.register("ai.check_cancel", (p, ctx) => aiCall(ctx, async () => (await added.cancelCheck(text(params(p).id, "id")), { ok: true })));
  server.register("ai.accept", (p, ctx) => aiCall(ctx, async () => added.accept(text(params(p).id, "id"), text(params(p).at, "at"))));
  server.register("ai.remove", (p, ctx) => aiCall(ctx, async () => (await added.remove(text(params(p).id, "id")), { ok: true })));
  server.register("session.set_mode", (p) => sessions.whenSettled(p, () => sessions.setMode(p)));
  server.register("session.set_permission", (p) => sessions.whenSettled(p, () => sessions.setPermission(p)));
  server.register("session.close", (p) => sessions.close(p));
  server.register("session.list", async (p, ctx) => {
    if (ctx.origin !== "remote") return sessions.list(p);
    // Only the chats of 5ilence: those of other programs are not for the phone.
    const { sessions: rows } = await sessions.list({ external: false }, phoneText);
    const now = new Map(sessions.states().chats.map((c) => [c.session_id, c.state] as const));
    const book = await prs.list();
    return { sessions: (rows as Array<Record<string, unknown>>).map((row) => phoneChat(row, now.get(String(row.session_id)) ?? "idle", book, sessions.unsent(String(row.session_id)))), external: [] };
  });
  // The folder a chat works in (T-082); Studio only, not in REMOTE_ALLOW.
  server.register("session.folder", (p) => sessions.folder(p));
  server.register("session.title", (p) => sessions.title(p));
  server.register("session.rename", (p) => sessions.rename(p));
  server.register("session.archive", (p) => sessions.archive(p));
  server.register("session.delete", async (p) => {
    const res = await sessions.delete(p);
    await prs.forget(res.deleted);
    return res;
  });
  server.register("session.prune", async (p) => {
    const res = await sessions.prune(p);
    await prs.forget(res.deleted);
    return res;
  });
  // The block at the top of Studio's history column (T-351.2). Both name files of this computer.
  server.register("session.overview", (p, ctx) => {
    localOnly(ctx);
    return sessions.overview(p);
  });
  // Studio's Changes tab (T-372.4): files of this computer, unmasked.
  server.register("session.changes", (p, ctx) => {
    localOnly(ctx);
    return sessions.whenSettled(p, () => sessions.changes(p));
  });
  server.register("session.changed_file", (p, ctx) => {
    localOnly(ctx);
    return sessions.whenSettled(p, () => sessions.changedFile(p));
  });
  server.register("session.stop_background", (p, ctx) => {
    localOnly(ctx);
    return sessions.stopBackground(p);
  });
  // The AIs that work for a chat's AI (T-372.7).
  server.register("session.child", (p, ctx) => {
    localOnly(ctx);
    return sessions.child(p);
  });
  server.register("session.stop_child", (p, ctx) => {
    localOnly(ctx);
    return sessions.stopChild(p);
  });
  server.register("session.output_path", (p, ctx) => {
    localOnly(ctx);
    return sessions.outputPath(p);
  });
  // PRs the chats opened (T-101); the caller (Studio main, on every core start) then gets `pr.changed`.
  server.register("pr.list", async (_p, ctx) => {
    localOnly(ctx);
    return { prs: await prs.subscribe(ctx.notify) };
  });
  // A PR opened outside the chat, attached by hand (T-194): one github.com PR link of a repo among the chat
  // folder's GitHub remotes, that gh can read. Refusals are results (the UI shows a sentence per reason).
  server.register("pr.attach", async (p, ctx): Promise<PrAttachResult> => {
    localOnly(ctx);
    const q = params(p);
    const sessionId = text(q.session_id, "session_id");
    const found = typeof q.url === "string" ? parsePrInput(q.url) : null;
    if (!found) return { ok: false, reason: "invalid_url" };
    const { folder } = await sessions.folder({ session_id: sessionId });
    if (!folder) return { ok: false, reason: "no_folder" };
    const repos = await readGithubRepos(folder);
    if (!repos.length) return { ok: false, reason: "no_repo" };
    if (!repos.some((r) => r.toLowerCase() === found.repo.toLowerCase())) return { ok: false, reason: "other_repo", repos };
    return prs.attach(sessionId, found);
  });
  // The user looks at this chat, or pressed Refresh on one of its PRs (T-351.1): read its open PRs now.
  server.register("pr.refresh", async (p, ctx): Promise<Record<string, never>> => {
    localOnly(ctx);
    const q = params(p);
    await prs.refresh(text(q.session_id, "session_id"), { ...(typeof q.url === "string" ? { url: q.url } : {}), force: q.force === true });
    return {};
  });
  // Take a PR off one chat (T-259); nothing on GitHub changes.
  server.register("pr.detach", async (p, ctx): Promise<PrDetachResult> => {
    localOnly(ctx);
    const q = params(p);
    return prs.detach(text(q.session_id, "session_id"), text(q.url, "url"));
  });
  /** Who asked how full a chat is: told to ask again when an account turns out to have changed (T-387). */
  const contextWatchers = new Set<(method: string, params?: unknown) => void>();
  server.register("session.context", (p, ctx) => {
    contextWatchers.add(ctx.notify);
    if (askWho) accounts.lookAtTerminals();
    return sessions.whenSettled(p, () => sessions.context(p));
  });
  server.register("models.list", (p) => sessions.models(p));
  server.register("session.rewind", (p) => sessions.limits.during(String(params(p).session_id), () => sessions.whenSettled(p, () => sessions.rewind(p))));
  server.register("session.rewind_preview", (p) => sessions.rewindPreview(p));
  server.register("session.rewind_undo", (p) => sessions.rewindUndo(p));
  server.register("session.rewind_state", (p) => sessions.rewindState(p));
  server.register("session.summarize", (p) => sessions.whenSettled(p, () => sessions.summarizeTurns(p)));
  server.register("session.compact", (p) => sessions.whenSettled(p, () => sessions.compact(p)));
  server.register("review.feedback", (p) => sessions.reviewFeedback(p));
  server.register("review.stats", () => sessions.reviewStats());
  server.register("session.fork", (p, ctx) => sessions.whenSettled(p, () => sessions.fork(p, ctx)));
  server.register("repo_config.review", (p) => sessions.reviewRepoConfig(p));
  server.register("repo_config.approve", (p) => sessions.approveRepoConfig(p));
  server.register("profile.status", (p) => sessions.profileStatus(p));
  server.register("permissions.rules", (p) => sessions.listRules(p));
  server.register("lesson.propose", (p) => sessions.lessonPropose(p));
  server.register("metrics.summary", (p) => sessions.metricsSummary(p));
  server.register("worktree.status", (p) => sessions.worktreeStatus(p));
  server.register("worktree.merge", (p) => sessions.worktreeMerge(p));
  server.register("worktree.discard", (p) => sessions.worktreeDiscard(p));
  // Which AI reviews and looks things up when the user asks (T-413); the phone neither sees nor changes it.
  server.register("role.list", (_p, ctx) => {
    localOnly(ctx);
    return sessions.roles.view();
  });
  server.register("role.set", async (p, ctx) => {
    localOnly(ctx);
    const { role, pick: raw } = params(p);
    if (!isRole(role)) throw new RpcFailure(ErrorCodes.InvalidParams, `role must be one of: ${ROLES.join(", ")}`);
    const pick = raw === null ? null : parsePick(raw);
    if (!pick && raw !== null) throw new RpcFailure(ErrorCodes.InvalidParams, "pick must be null or an AI with its model and effort");
    const known = async (p: RolePick) => {
      // Turning off that chats hand it work by themselves needs nothing of the AI, and must work when it is gone (T-414).
      const now = sessions.roles.get(role);
      if (p.auto === false && now?.auto && now.cli === p.cli) return { ...now, auto: false };
      const ai = (await sessions.aiList()).ais.find((a) => a.id === p.cli);
      if (!ai) throw new RpcFailure(ErrorCodes.InvalidParams, `unknown AI: ${p.cli}`);
      return ai.features.model ? p : { cli: p.cli, ...(p.auto !== undefined ? { auto: p.auto } : {}) };
    };
    await sessions.roles.set(role, pick && (() => known(pick)));
    void audit.append({ session: "", kind: "role.set", detail: { role, pick } }).catch(() => undefined);
    return sessions.roles.view();
  });
  server.register("core.set_limit", (p) => sessions.setLimit(p));
  // Away jobs (T-280.3). Only the real Studio core may use the installed sandbox: a test or fake-AI core would stop and
  // empty the one of the user's running job. The phone looks at them and stops them (T-280.10), and in projects the
  // user allowed it gives them and answers (T-280.7): what it gets goes through `jobs/phone.ts`, chosen fields with secrets
  // masked, and codes for errors.
  const push = new Push({ dataDir, allowed: () => remote.status().enabled, ...(opts.sendPush ? { send: opts.sendPush } : {}) });
  const tellPhone = (state: JobState) => {
    const what = ({ done: "done", needs_you: "need", failed: "fail", interrupted: "fail" } as const)[state as "done"];
    // Stopped: by the user, who knows.
    if (what) push.notify(what).catch((e: unknown) => console.error(`[core] push: ${e instanceof Error ? e.message : String(e)}`));
  };
  // A chat waits (T-327.4): not at once, the user is most often at the computer. Cards of the same moment are one notice.
  let toldOfChat = 0;
  const tellOfChat = (still: () => boolean): void => {
    const any = () => sessions.states().chats.some((c) => c.state === "needs_you");
    const timer = setTimeout(() => {
      if (still() && !any()) return tellOfChat(still); // a plan, and its turn has not ended yet
      if (!still() || Date.now() - toldOfChat < 5_000) return;
      toldOfChat = Date.now();
      push.chat(any).catch((e: unknown) => console.error(`[core] push: ${e instanceof Error ? e.message : String(e)}`));
    }, opts.tellPhoneMs ?? 60_000);
    timer.unref?.();
  };
  // An account is to be verified (T-417): once per mark, unless the user is at it already.
  const tellOfAccount = (waits: () => boolean): void => {
    const timer = setTimeout(() => {
      push.chat(waits, "acct").catch((e: unknown) => console.error(`[core] push: ${e instanceof Error ? e.message : String(e)}`));
    }, opts.tellPhoneMs ?? 60_000);
    timer.unref?.();
  };
  // Chats were cut off when the last core went away (T-359). As above, the user may be at the computer and see it there.
  const tellOfCuts = (): void => {
    const timer = setTimeout(() => {
      const still = async () => (await sessions.cutOff()).chats.length > 0;
      sessions
        .cutOffNews()
        .then((told) => (told ? push.chat(still, "halt", told) : undefined))
        .catch((e: unknown) => console.error(`[core] push: ${e instanceof Error ? e.message : String(e)}`));
    }, opts.tellPhoneMs ?? 60_000);
    timer.unref?.();
  };
  let remoteKnown: Promise<unknown> = Promise.resolve();
  const jobs = new Jobs({
    dataDir,
    home: opts.home ?? silenceHome(),
    approvals: new RepoApprovals(dataDir),
    audit,
    ...(opts.sessions?.claudeDir ? { claudeDir: opts.sessions.claudeDir } : {}),
    // Not before it is known whether the phone may be told: a job can end in the first moments of the core (T-280.4).
    onEnd: (state) => void remoteKnown.then(() => tellPhone(state)),
    ...(opts.jobs ?? {}),
    ...(opts.jobs?.sandbox || opts.host === "electron-utility" ? {} : { off: true }),
  });
  /** `still`: whether the phone is in is noted before anything else is done, as in `chatCall`; what begins something for it asks again. */
  const jobCall = async <T>(ctx: { origin?: string }, fn: (still: StillIn) => Promise<T> | T, phoneToo = false): Promise<T> => {
    if (!phoneToo) localOnly(ctx);
    const { outs } = sessions.phoneCall();
    try {
      return await fn(() => {
        if (sessions.phoneCall().outs !== outs) throw phoneOut();
      });
    } catch (e) {
      if (ctx.origin === "remote") {
        const told = phoneError(e);
        if ((told.data as { code: string }).code === "internal") console.error(`[core] remote: ${e instanceof Error ? e.message : String(e)}`);
        throw told;
      }
      if (e instanceof JobRefused) throw new RpcFailure(ErrorCodes.InvalidRequest, e.message, { problems: e.problems });
      throw e;
    }
  };
  const jobId = (p: unknown) => text(params(p).id, "id");
  // The phone names a project the user allowed, never a folder.
  const notAllowed = () => new RpcFailure(ErrorCodes.NotAllowedRemotely, "this project may not be used from the phone: allow it in Studio, Settings, Phone", { code: "not_allowed" });
  const projectOf = async (p: unknown): Promise<PhoneProject> => {
    const { project } = params(p);
    const found = (await phone.projects()).find((x) => x.id === project);
    if (!found) throw notAllowed();
    return found;
  };
  const isAllowed = async (id: string): Promise<boolean> => {
    const projects = await phone.projects();
    return jobs.is(id, (job) => projects.some((x) => inProject(job, x)));
  };
  const askPin = async (pin: unknown): Promise<void> => {
    const tried = await phone.tryPin(pin);
    if ("ok" in tried) return;
    // One line for each wrong try; a locked PIN is not tried any more.
    if (tried.code === "pin_wrong" || (tried.code === "pin_locked" && tried.now)) {
      void audit.append({ session: "", kind: "phone.pin", detail: tried.code === "pin_wrong" ? { result: "wrong", left: tried.left } : { result: "locked" } }).catch(() => undefined);
    }
    throw new RpcFailure(ErrorCodes.InvalidRequest, "the PIN was not accepted", { code: tried.code, ...(tried.code === "pin_wrong" ? { left: tried.left } : {}) });
  };
  /** Model and effort of a job from the phone: those of the last job there with this AI. Its record has Claude's own names; the lists of Studio do not. */
  const pickFor = (x: PhoneProject, cli: JobCli): Pick<JobRecord, "model" | "effort"> => {
    const { model, effort } = jobs.latest((job) => job.cli === cli && inProject(job, x)) ?? {};
    return { ...(model ? { model } : {}), ...(effort ? { effort } : {}) };
  };
  server.register("job.projects", (_p, ctx) =>
    jobCall(ctx, async () => {
      const projects = await phone.projects();
      const others = (x: PhoneProject) => Object.fromEntries(JOB_CLIS.filter((cli) => cli !== "claude").map((cli) => [cli, pickFor(x, cli)] as const).filter(([, pick]) => Object.keys(pick).length));
      const twice = (name: string) => projects.filter((x) => x.name === name).length > 1;
      return { projects: projects.map((x) => ({ id: x.id, name: twice(x.name) ? `${x.name} (${basename(dirname(x.root))}/${basename(x.root)})` : x.name, ...pickFor(x, "claude"), ...others(x) })) };
    }, true),
  );
  server.register("job.check", (p, ctx) =>
    jobCall(ctx, async () => {
      if (ctx.origin !== "remote") return jobs.check(text(params(p).workspace, "workspace"), jobCli(p));
      const { folder } = await projectOf(p);
      const [check, start] = await Promise.all([jobs.check(folder, jobCli(p)), jobs.startPoint(folder)]);
      return phoneCheck(check, start);
    }, true),
  );
  server.register("job.start", (p, ctx) =>
    jobCall(ctx, async (still) => {
      if (ctx.origin !== "remote") return jobs.start(startJob(params(p)));
      const x = await projectOf(p);
      const { goal, criteria, request_id, default_model } = params(p);
      if (typeof request_id !== "string" || !/^[0-9a-f-]{8,64}$/.test(request_id)) throw new RpcFailure(ErrorCodes.InvalidParams, "request_id is required");
      const usual = default_model === true;
      const cli = jobCli(p);
      const order = startJob({ workspace: x.folder, goal, criteria, cli });
      const res = await jobs.startOnce({ ...order, ...(usual ? {} : (pickFor(x, cli) as Pick<typeof order, "model" | "effort">)), request_id, still, same: [x.git_dir.toLowerCase(), order.goal, order.criteria, usual, ...(cli === "claude" ? [] : [cli])] });
      remoteAudit("job.start", res.id);
      return res;
    }, true),
  );
  // Studio gets `job.changed` from now on. The phone does not: it asks again while its screen is on.
  server.register("job.list", (_p, ctx) =>
    jobCall(ctx, () => {
      if (ctx.origin === "remote") return { jobs: jobs.list().map(phoneSummary) };
      sessions.pageIs(ctx); // Studio's main process asks on every start of the core, on the connection of its page
      return { jobs: jobs.list(ctx.notify) };
    }, true),
  );
  server.register("job.get", (p, ctx) =>
    jobCall(ctx, async () => {
      const id = jobId(p);
      const got = await jobs.get(id);
      return ctx.origin === "remote" ? phoneJob(got, await isAllowed(id)) : got;
    }, true),
  );
  server.register("job.diff", (p, ctx) =>
    jobCall(ctx, async () => {
      const index = params(p).index;
      if (typeof index !== "number" || !Number.isInteger(index) || index < 0) throw new RpcFailure(ErrorCodes.InvalidParams, "index is required");
      const id = jobId(p);
      const phone = ctx.origin === "remote";
      if (phone && staysHere((await jobs.get(id)).job.result?.files[index]?.path ?? "")) return { secret_file: true };
      const diff = await jobs.diff(id, index);
      return diff === null ? { too_big: true } : phone ? phoneDiff(diff) : { diff };
    }, true),
  );
  server.register("job.branch", (p, ctx) => jobCall(ctx, () => jobs.branch(jobId(p), text(params(p).name, "name"))));
  server.register("job.stop", (p, ctx) =>
    jobCall(ctx, () => {
      if (ctx.origin === "remote") remoteAudit("job.stop", params(p).id);
      return jobs.stop(jobId(p));
    }, true),
  );
  server.register("job.resume", (p, ctx) =>
    jobCall(ctx, async (still) => {
      const { answer } = params(p);
      if (answer !== undefined && (typeof answer !== "string" || !answer.trim() || answer.length > 20_000)) throw new RpcFailure(ErrorCodes.InvalidParams, "answer must be 1 to 20000 characters");
      const id = jobId(p);
      if (ctx.origin === "remote") {
        // An answer is free text that the AI follows, and the phone reads what came of it: as much as giving a job.
        if (!(await isAllowed(id))) throw notAllowed();
        remoteAudit("job.resume", id);
        await jobs.resume(id, answer, { asked: params(p).asked, still });
      } else await jobs.resume(id, answer);
      return { ok: true };
    }, true),
  );
  // To GitHub (T-280.6): first what would go there, then the push of just that. The phone does it in allowed projects, with
  // the PIN of the user every time, and not everything (T-280.14, `publish.ts`).
  server.register("job.push_check", (p, ctx) =>
    jobCall(ctx, async () => {
      const id = jobId(p);
      if (ctx.origin !== "remote") return jobs.pushCheck(id);
      if (!(await isAllowed(id))) throw notAllowed();
      return phonePlan(await jobs.pushCheck(id, { phone: true }), (await phone.view()).pin);
    }, true),
  );
  server.register("job.push", (p, ctx) =>
    jobCall(ctx, async (still) => {
      const { id, token, pin } = params(p);
      if (ctx.origin !== "remote") return jobs.push(text(id, "id"), text(token, "token"));
      await askPin(pin); // before anything else: without it the answers tell nothing
      if (!(await isAllowed(text(id, "id")))) throw notAllowed();
      const wanted = text(token, "token");
      remoteAudit("job.push", id);
      return phonePush(await jobs.push(text(id, "id"), wanted, still));
    }, true),
  );
  server.register("job.discard", (p, ctx) =>
    jobCall(ctx, async () => {
      return { ok: true, ...(await jobs.discard(jobId(p), params(p).leftovers_only === true)) };
    }),
  );
  // The sandbox itself (T-286): only for the user who presses a button in Studio. `localOnly`, and not in `REMOTE_ALLOW`.
  server.register("sandbox.setup", (_p, ctx) => jobCall(ctx, () => jobs.setup.state(ctx.notify)));
  server.register("sandbox.check", (_p, ctx) => jobCall(ctx, async () => ({ problem: await jobs.sandboxProblem() })));
  server.register("sandbox.install", (_p, ctx) => jobCall(ctx, () => jobs.setup.install()));
  server.register("sandbox.sign_in", (p, ctx) => jobCall(ctx, () => jobs.setup.signIn(jobCli(p))));
  server.register("sandbox.cancel", (_p, ctx) => jobCall(ctx, () => jobs.setup.cancel()));
  // Always allowed, like Stop: no switch and no project is asked (T-327.6).
  server.register("core.stop_all", async (_p, ctx) => {
    if (ctx.origin === "remote") remoteAudit("core.stop_all", "");
    return stopAll(sessions, jobs);
  });
  // Studio's tray Quit (T-007): main asks how many chats and away jobs would be stopped.
  server.register("session.running", () => ({ count: sessions.runningCount().count, jobs: jobs.active, commands: runs.running }));
  // Studio's page reloaded (T-213): the turns still running and the cards still waiting. Studio only.
  server.register("session.pending", async (_p, ctx) => {
    localOnly(ctx);
    await Promise.all([sessions.waiting.ready(), sessions.picks.ready()]);
    return sessions.pending(ctx);
  });
  // The chats cut off when 5ilence went away (T-359). Studio only: the phone has `cut` in its list and in a chat's history.
  server.register("session.cut_off", (_p, ctx) => {
    localOnly(ctx);
    return sessions.cutOff();
  });
  // What Studio's page missed or had not saved (T-381). Studio only.
  server.register("session.sync", (p, ctx) => {
    localOnly(ctx);
    return sessions.sync(p);
  });
  // Full-text search of every chat's messages (T-180); reads `chat.jsonl` only, cached per file.
  const chatSearch = new ChatSearch(dataDir);
  server.register("session.search", (p) => {
    let q: ReturnType<typeof searchParams>;
    try {
      q = searchParams(params(p));
    } catch (e) {
      throw new RpcFailure(ErrorCodes.InvalidParams, (e as Error).message);
    }
    return chatSearch.search(q.query, q.ids, q.limit);
  });
  server.register("session.external", (p) => sessions.externalSessions(p));
  server.register("session.external_messages", (p) => sessions.externalMessages(p));
  server.register("lesson.apply", (p) => sessions.lessonApply(p));
  // Studio panes Claude Code has no RPC for (roadmap 2.1b): file tree, file viewer, images, terminal.
  server.register("fs.tree", async (p) => {
    const q = params(p);
    const max = typeof q.max_entries === "number" && q.max_entries > 0 ? Math.floor(q.max_entries) : wsFs.TREE_MAX_DEFAULT;
    return { tree: await wsFs.tree(text(q.workspace, "workspace"), max) };
  });
  server.register("fs.list", async (p) => {
    const q = params(p);
    return { entries: await wsFs.list(text(q.workspace, "workspace"), typeof q.path === "string" ? q.path : "") };
  });
  server.register("fs.git_status", async (p) => ({ files: await wsFs.gitStatus(text(params(p).workspace, "workspace")) }));
  // Explorer auto-refresh (T-109): one watched workspace; changes go out as `fs.changed`.
  let notifyFs: ((method: string, params?: unknown) => void) | null = null;
  const fsWatcher = new WorkspaceWatcher((change) => notifyFs?.("fs.changed", change));
  server.register("fs.watch", async (p, ctx) => {
    notifyFs = ctx.notify;
    await fsWatcher.start(text(params(p).workspace, "workspace"));
    return { ok: true };
  });
  server.register("fs.unwatch", (p) => {
    fsWatcher.stop(text(params(p).workspace, "workspace"));
    return { ok: true };
  });
  server.register("fs.read", async (p) => {
    const q = params(p);
    return { text: await wsFs.read(text(q.workspace, "workspace"), text(q.path, "path")) };
  });
  server.register("fs.read_image", async (p) => {
    const q = params(p);
    return wsFs.readImage(text(q.workspace, "workspace"), text(q.path, "path"));
  });
  server.register("terminal.start", (p, ctx) => {
    const q = params(p);
    const sid = text(q.session_id, "session_id");
    const { started, stale } = terminals.start(
      sid,
      { cwd: sessions.cwdOf(sid), cols: termSize(q.cols, 80), rows: termSize(q.rows, 24) },
      (id, data) => ctx.notify("session.event", { session_id: id, event: { type: "terminal", data } }),
      q.if_missing === true,
    );
    return stale ? { ok: true, started, stale } : { ok: true, started };
  });
  server.register("terminal.write", (p) => {
    const q = params(p);
    const data = typeof q.data === "string" ? q.data : "";
    if (typeof q.run_id === "string") runs.write(text(q.session_id, "session_id"), q.run_id, data);
    else terminals.write(text(q.session_id, "session_id"), data);
    return { ok: true };
  });
  server.register("terminal.resize", (p) => {
    const q = params(p);
    if (typeof q.run_id === "string") runs.resize(text(q.session_id, "session_id"), q.run_id, termSize(q.cols, 80), termSize(q.rows, 24));
    else terminals.resize(text(q.session_id, "session_id"), termSize(q.cols, 80), termSize(q.rows, 24));
    return { ok: true };
  });
  // Run on a command card (T-394). Studio only: the phone asks the AI to run it, which goes through its permissions.
  server.register("terminal.run", async (p, ctx): Promise<RunResult> => {
    localOnly(ctx);
    const q = params(p);
    const sid = text(q.session_id, "session_id");
    const runId = text(q.run_id, "run_id");
    const command = text(q.command, "command");
    if (!runnable(command)) throw new RpcFailure(ErrorCodes.InvalidParams, "only one line that shows all it does can run");
    const at = await sessions.runContext(sid);
    if (!at) return { state: "no_folder" };
    // The chat moved (into its worktree) since the card was drawn: it would run somewhere else than the card says.
    if (typeof q.cwd === "string" && !samePath(q.cwd, at.cwd)) return { state: "moved", cwd: at.cwd };
    const { ask, codes } = judgeRun(command, { workspace: at.cwd, chatDir: at.chatDir, coreDir: at.coreDir });
    const told = Array.isArray(q.confirmed) && q.confirmed.length === codes.length && codes.every((c) => (q.confirmed as unknown[]).includes(c));
    const note = (result: string) => void audit.append({ session: sid, kind: "terminal.run", detail: { command, cwd: at.cwd, codes, ask, result } }).catch(() => undefined);
    if (ask === "never") {
      note("blocked");
      return { state: "blocked", codes };
    }
    if (ask === "ask" && !told) return { state: "ask", codes };
    const run = runs.start(sid, runId, command, { cwd: at.cwd, cols: termSize(q.cols, 120), rows: termSize(q.rows, 24) }, (event) => ctx.notify("session.event", { session_id: sid, event }));
    if (!run) return { state: "too_many" };
    note("started");
    return { state: "started", run };
  });
  server.register("terminal.run_stop", async (p, ctx) => {
    localOnly(ctx);
    const q = params(p);
    await runs.stop(text(q.session_id, "session_id"), text(q.run_id, "run_id"));
    return { ok: true };
  });
  // "Ask the AI to fix it": the end of the output for the user's message. The chat counts as having read outside text from then on.
  server.register("terminal.run_report", async (p, ctx) => {
    localOnly(ctx);
    const q = params(p);
    const sid = text(q.session_id, "session_id");
    const report = runs.report(sid, text(q.run_id, "run_id"));
    await sessions.taintBy(sid, "command output");
    return { text: report };
  });
  // The commands of a chat with their output, for a page that reloaded.
  server.register("terminal.runs", (p, ctx) => {
    localOnly(ctx);
    return { runs: runs.list(text(params(p).session_id, "session_id")) };
  });
  // Settings → Data → Open folder.
  server.register("core.data_dir", () => ({ path: dataDir }));

  // Saved CLI accounts (T-227): local clients only; nothing here returns a token.
  const accounts = new Accounts({
    store,
    slots,
    gates: { claude: claudeGate, codex: codexGate, agy: agyGate },
    host: {
      cliBusy: (cli) => sessions.cliBusy(cli),
      closeCli: (cli) => sessions.closeCli(cli),
      accountSwitched: (cli, id) => {
        sessions.limits.account(cli, id);
        sessions.accountSwitched(cli);
        marks.clear(cli);
        void signedOut.look(cli);
      },
      removed: (cli, id) => sessions.limits.gone({ cli, account: id }),
      onTerminal: (cli) => sessions.accounts.onTerminal(cli) || sessions.limits.waitsFor({ cli, account: SHARED }),
      terminalChanged: (cli) => {
        sessions.accounts.terminalChanged(cli);
        sessions.accountSwitched({ cli, account: SHARED });
        sessions.limits.gone({ cli, account: SHARED });
        return sessions.limits.settle();
      },
      leave: (cli, id) => sessions.accounts.leave(cli, id),
      renewed: (cli, id) => {
        sessions.limits.table.taken({ cli, account: id });
        sessions.accountSwitched({ cli, account: id });
        return sessions.accounts.renewed(cli, id);
      },
      accountTimes: sessions.accountTimes,
    },
    // Claude Code is gone 3.5 s after it was closed (measured, 2.1.358 on Windows), and only then writes no login any more.
    lingerMs: { claude: opts.accounts?.gate ? 0 : 4000 },
    audit: (kind, detail) => void audit.append({ session: "", kind, detail }).catch(() => undefined),
    onTerminalChanged: (cli) => {
      for (const w of contextWatchers) {
        try {
          w("context.changed", { cli });
        } catch {
          contextWatchers.delete(w);
        }
      }
    },
    ...(opts.accounts?.loginSpawn ? { loginSpawn: opts.accounts.loginSpawn } : {}),
    // A sign-in that worked proves nothing yet: only an answer does (T-421). Not on the login in use, so no gate and no mark of it.
    answers: async (cli, login) => {
      const r = await tryAgy({
        accountsDir: store.dir,
        coreAgyDir: join(dataDir, "agy"),
        login,
        backend: (dir, heard) => {
          const fake = opts.sessions?.backends?.agy;
          if (fake) heard.add(opts.accounts?.agySays?.() ?? "");
          return fake ?? new AgyBackend({ dataDir: dir, spawnFn: (...a) => heard.listen(agySpawn(...a)) });
        },
        ask: (backend, over) => sessions.askOnce(cli, { ...CHECK, on: { backend, over } }),
      });
      void audit.append({ session: "", kind: "accounts.verify_check", detail: { cli, ...r.check, detail: undefined } }).catch(() => undefined);
      return r;
    },
    // `codex login` runs under `cmd.exe` on Windows: stopping it means the whole tree.
    killTree: opts.accounts?.killTree ?? killTree,
  });
  // Fake AIs (tests) with the user's real slots: nothing asks the real Claude who is signed in.
  const askWho = Boolean(opts.accounts?.slots) || !opts.sessions?.backends;
  sessions.onTurnEnd = (cli) => {
    void accounts.saveBack(cli);
    // One after the other: what the first one hears is kept for the second.
    if (askWho) void accounts.lookAtTerminal(cli).catch(() => undefined).then(() => signedOut.look(cli));
  };
  void accounts.sweep().catch(() => undefined);
  // Nothing goes on by itself before it is known which account each AI is on, nor on one that is gone or somebody else's by now (T-418.3).
  sessions.limits.ready = Promise.all(
    Object.entries(slots).map(async ([cli, slot]) => {
      const id = slot.unsupported ? SHARED : await accounts.inUse(cli).catch(() => undefined);
      if (id !== undefined) sessions.limits.named(cli, id);
    }),
  ).then(() => sessions.limits.table.changed());
  sessions.limits.switching = (cli) => accounts.isSwitching(cli);
  sessions.limits.stillThere = async ({ cli, account }) => {
    if (askWho && account === SHARED) await accounts.lookAtTerminal(cli).catch(() => undefined);
    return accounts.has(cli, account);
  };
  const accountCall = async <T>(ctx: { origin?: string }, fn: () => Promise<T> | T): Promise<T> => {
    if (ctx.origin === "remote") throw new RpcFailure(ErrorCodes.NotAllowedRemotely, "local clients only");
    try {
      return await fn();
    } catch (e) {
      if (e instanceof AccountError) throw new RpcFailure(ErrorCodes.InvalidRequest, e.message, { code: e.code });
      throw e;
    }
  };
  server.register("accounts.list", (_p, ctx) =>
    accountCall(ctx, async () => {
      const all = await accounts.list();
      return { ...all, clis: all.clis.map((c) => (marks.get(c.cli) ? { ...c, needsVerify: true as const } : c)) };
    }),
  );
  // Verify on the card of a turn that failed over it (T-417): the user does it in agy's own screen, in a terminal of the chat.
  server.register("accounts.verify", (p, ctx) =>
    accountCall(ctx, async () => {
      const q = params(p);
      const sid = text(q.session_id, "session_id");
      const runId = text(q.run_id, "run_id");
      const slot = slots.agy;
      if (q.cli !== "agy") throw new RpcFailure(ErrorCodes.InvalidParams, "only for agy");
      if (!(await sessions.runContext(sid))) return { state: "no_folder" };
      const { email, saved } = params(q.account);
      const now = slot?.usesShared && !(await slot.usesShared()) ? undefined : ((askWho ? await slot?.sharedWho?.() : undefined) ?? {});
      // A terminal knows only its own login, so nothing here helps an account of Settings.
      if (saved || !now || (typeof email === "string" && now.email && now.email.toLowerCase() !== email.toLowerCase())) return { state: "other_account" };
      const there = runs.own(sid);
      if (there) return { state: "started", run: there };
      const { cwd, run, env, done } = verifyTerminal();
      const left = marks.attend("agy");
      const over = () => {
        left();
        void done();
      };
      let started: Run | null = null;
      try {
        started = runs.start(sid, runId, "agy", { cwd, cols: termSize(q.cols, 120), rows: termSize(q.rows, 24) }, (event) => ctx.notify("session.event", { session_id: sid, event }), { run, env, onEnd: over });
      } finally {
        if (!started) over();
      }
      if (!started) return { state: "too_many" };
      void audit.append({ session: sid, kind: "accounts.verify", detail: { cli: "agy" } }).catch(() => undefined);
      return { state: "started", run: started };
    }),
  );
  // Whether the account answers now: one short question, in an empty folder.
  const check = oneCheck(async () => {
    const was = marks.get("agy");
    const left = marks.attend("agy");
    const r = await checkAnswers(() => sessions.askOnce("agy", CHECK)).finally(left);
    // Its turn took the mark off: chats opened while it was there hold the login of then. With no mark, those that are open may be fine and at work.
    if (r.state === "ok" && was && !marks.get("agy")) sessions.outdate("agy");
    void audit.append({ session: "", kind: "accounts.verify_check", detail: { cli: "agy", ...r, detail: undefined } }).catch(() => undefined);
    return r;
  });
  server.register("accounts.verify_check", (p, ctx) =>
    accountCall(ctx, () => {
      if (params(p).cli !== "agy") throw new RpcFailure(ErrorCodes.InvalidParams, "only for agy");
      return check();
    }),
  );
  server.register("accounts.switch", (p, ctx) => accountCall(ctx, () => accounts.switch(text(params(p).cli, "cli"), text(params(p).id, "id"))));
  server.register("accounts.rename", (p, ctx) => accountCall(ctx, () => accounts.rename(text(params(p).cli, "cli"), text(params(p).id, "id"), text(params(p).label, "label"))));
  // One chat goes on with another account (T-418.2).
  server.register("session.set_account", (p, ctx) => accountCall(ctx, () => sessions.limits.during(String(params(p).session_id), () => sessions.whenSettled(p, () => sessions.accounts.set(p, accounts)))));
  // Where a chat could go when the account in use is out (T-418.3). Nothing is switched: the user picks.
  server.register("accounts.best", (p, ctx) =>
    accountCall(ctx, async () => {
      const cli = text(params(p).cli, "cli");
      // Its number may be of whoever was signed in there before.
      if (askWho) await accounts.lookAtTerminal(cli, true).catch(() => undefined);
      return mostLeft(await accounts.others(cli), sessions.limits.table.byAccount().accounts[cli] ?? {}, sessions.limits.now()) ?? {};
    }),
  );
  server.register("accounts.remove", (p, ctx) => accountCall(ctx, () => accounts.remove(text(params(p).cli, "cli"), text(params(p).id, "id"))));
  server.register("accounts.add", (p, ctx) => accountCall(ctx, () => accounts.add(text(params(p).cli, "cli"), (ev) => ctx.notify("accounts.login", ev), typeof params(p).expect === "string" ? text(params(p).expect, "expect") : undefined)));
  // For Studio main, which opens the page and keeps the link from Studio's own page (`verifyPage.ts`).
  server.register("accounts.verify_link", (p, ctx) => accountCall(ctx, () => accounts.verifyLink(text(params(p).cli, "cli"), text(params(p).login_id, "login_id"))));
  server.register("accounts.verify_continue", (p, ctx) => accountCall(ctx, () => accounts.goOn(text(params(p).cli, "cli"), text(params(p).login_id, "login_id"))));
  server.register("accounts.add_cancel", (p, ctx) => accountCall(ctx, () => accounts.addCancel(text(params(p).cli, "cli"), typeof params(p).login_id === "string" ? text(params(p).login_id, "login_id") : undefined)));

  // Shared MCP servers (T-379.1): local clients only; nothing here returns a secret.
  const mcpCall = async <T>(ctx: { origin?: string }, fn: () => Promise<T>): Promise<T> => {
    if (ctx.origin === "remote") throw new RpcFailure(ErrorCodes.NotAllowedRemotely, "local clients only");
    try {
      return await fn();
    } catch (e) {
      if (e instanceof McpError) throw new RpcFailure(ErrorCodes.InvalidRequest, e.message, { code: e.code, ...(e.detail ? { detail: e.detail } : {}) });
      if (e instanceof RpcFailure) throw e;
      // Its text could hold what was typed.
      throw new RpcFailure(ErrorCodes.Internal, "the MCP servers could not be read or saved");
    }
  };
  server.register("mcp.list", (_p, ctx) => mcpCall(ctx, () => mcp.list()));
  server.register("mcp.save", (p, ctx) => mcpCall(ctx, async () => mcp.save(mcpInput(params(p)))));
  server.register("mcp.remove", (p, ctx) => mcpCall(ctx, async () => (await mcp.remove(text(params(p).id, "id")), { ok: true })));
  server.register("mcp.set_enabled", (p, ctx) => mcpCall(ctx, async () => mcp.setEnabled(text(params(p).id, "id"), params(p).enabled === true)));
  server.register("mcp.check", (p, ctx) => mcpCall(ctx, async () => mcp.check(text(params(p).id, "id"), Number(params(p).revision))));
  server.register("mcp.check_cancel", (p, ctx) => mcpCall(ctx, async () => (await mcp.cancelCheck(text(params(p).id, "id")), { ok: true })));
  server.register("mcp.tools", (p, ctx) => mcpCall(ctx, async () => mcp.tools(text(params(p).id, "id"))));
  server.register("mcp.revoke", (p, ctx) => mcpCall(ctx, async () => {
    const { id, dir, tool } = params(p);
    // One of the two alone would be read as "all of it".
    return mcp.revoke(text(id, "id"), dir === undefined && tool === undefined ? undefined : { dir: text(dir, "dir"), tool: text(tool, "tool") });
  }));
  server.register("mcp.approve", (p, ctx) => mcpCall(ctx, async () => mcp.approve(text(params(p).id, "id"), Number(params(p).revision), text(params(p).hash, "hash"))));
  server.register("mcp.reset", (_p, ctx) => mcpCall(ctx, () => mcp.reset()));

  // Remote clients over WebSocket (roadmap 4.1, T-014): loopback + token, `REMOTE_ALLOW` only.
  const remote: RemoteServer = new RemoteServer({
    dataDir,
    ...(opts.remoteWebDir ? { webDir: opts.remoteWebDir } : {}),
    ...(opts.remotePort && !opts.remote ? { port: opts.remotePort } : {}),
    ...(opts.remote ? { port: opts.remote.port, ...(opts.remote.heartbeatMs ? { heartbeatMs: opts.remote.heartbeatMs } : {}), ...(opts.remote.netTimes ? { netTimes: opts.remote.netTimes } : {}) } : {}),
    ...(opts.tailscale ? { tailscale: opts.tailscale } : {}),
    onClient: (transport) => server.attach(transport, { origin: "remote", allow: REMOTE_ALLOW, onClose: (ctx) => sessions.detach(ctx) }),
    // One phone (T-327.8): the notices of the one before end with its key.
    onPhoneGone: async () => {
      await sessions.phoneIsOut();
      await push.forget().catch((e: Error) => console.error(`[core] push: ${e.message}`));
    },
    onPaired: () => remoteAudit("pair", ""),
    onChange: () => void tellRemote(),
  });
  const remoteView = async () => {
    const summary = await push.summary();
    return { ...remote.status(), push: summary }; // the status last: it is the one of this moment
  };
  /** Studio, once it asked for `remote.status`. */
  const remoteWatchers = new Set<(method: string, params?: unknown) => void>();
  async function tellRemote(): Promise<void> {
    if (!remoteWatchers.size) return;
    const view = await remoteView().catch(() => null);
    if (!view) return;
    for (const w of remoteWatchers) {
      try {
        w("remote.changed", view);
      } catch {
        remoteWatchers.delete(w);
      }
    }
  }
  function remoteAudit(method: string, session: unknown, more: Record<string, unknown> = {}): void {
    void audit.append({ session: typeof session === "string" ? session : "", kind: "remote", detail: { method, ...more } }).catch(() => undefined);
  }
  const localOnly = (ctx: { origin?: string }) => {
    if (ctx.origin === "remote") throw new RpcFailure(ErrorCodes.NotAllowedRemotely, "local clients only");
  };
  server.register("remote.status", async (_p, ctx) => {
    localOnly(ctx);
    remoteWatchers.add(ctx.notify);
    remote.look();
    return remoteView();
  });
  server.register("remote.set", async (p, ctx) => {
    localOnly(ctx);
    const q = params(p);
    if (q.enabled === false) await sessions.phoneIsOut();
    await remote.set({
      ...(typeof q.enabled === "boolean" ? { enabled: q.enabled } : {}),
      ...(typeof q.pairing === "boolean" ? { pairing: q.pairing } : {}),
      ...(q.unpair === true ? { unpair: true } : {}),
      ...(q.connect === true ? { connect: true } : {}),
    });
    if (q.enabled === false) await sessions.phoneIsOut(); // what it still started while it was being cut off
    if (q.open_tailscale === true) remote.openTailscale();
    if (q.unpair === true) remoteAudit("unpair", "");
    return remoteView();
  });
  // Allow or Deny for the phone that asks to be paired: never by a phone.
  server.register("remote.answer", async (p, ctx) => {
    localOnly(ctx);
    const { id, allow } = params(p);
    if (typeof allow !== "boolean") throw new RpcFailure(ErrorCodes.InvalidParams, "allow must be true or false");
    const answered = await remote.answer(text(id, "id"), allow);
    return { ...(await remoteView()), answered };
  });
  // What the phone may do beyond looking (T-280.7).
  server.register("phone.settings", (_p, ctx) => {
    localOnly(ctx);
    return phone.view();
  });
  server.register("phone.set", async (p, ctx) => {
    localOnly(ctx);
    const { chats, approve, allow, remove, reset, pin, remove_pin } = params(p);
    const note = (detail: Record<string, unknown>) => void audit.append({ session: "", kind: "phone.set", detail }).catch(() => undefined);
    try {
      if (reset === true) {
        await phone.reset();
        note({ reset });
      }
      if (typeof chats === "boolean") {
        await phone.setChats(chats);
        note({ chats });
      }
      if (typeof approve === "boolean") {
        await phone.setApprove(approve);
        note({ approve });
      }
      if (allow !== undefined) note({ allow: (await phone.allow(text(allow, "allow"))).root });
      if (remove !== undefined) {
        await phone.remove(text(remove, "remove"));
        note({ remove });
      }
      if (remove_pin === true) {
        await phone.removePin();
        note({ remove_pin });
      }
      if (pin !== undefined) {
        await phone.setPin(pin);
        note({ new_pin: true });
      }
    } catch (e) {
      throw e instanceof RpcFailure ? e : new RpcFailure(ErrorCodes.InvalidRequest, e instanceof Error ? e.message : String(e));
    }
    return phone.view();
  });
  // Notices on the phone (T-280.10): the phone turns them on for itself.
  const endpoint = (p: unknown) => text(params(p).endpoint, "endpoint");
  server.register("push.status", (p) => push.status(typeof params(p).endpoint === "string" ? endpoint(p) : undefined));
  server.register("push.subscribe", async (p) => {
    try {
      await push.subscribe(params(p).subscription);
    } catch (e) {
      throw new RpcFailure(ErrorCodes.InvalidParams, e instanceof Error ? e.message : String(e));
    }
    return { ok: true };
  });
  server.register("push.unsubscribe", async (p) => {
    await push.forget(endpoint(p));
    return { ok: true };
  });
  server.register("push.test", (p) => push.test(endpoint(p)));
  const remoteOn = opts.remote !== undefined ? opts.remote !== false : opts.host === "electron-utility";
  // Only now is it known whether the phone may be told: about jobs the last core died with, else what it could not send.
  if (remoteOn) {
    const up = remote.start();
    remoteKnown = up.catch(() => undefined);
    void up
      .then(async () => {
        tellOfCuts();
        if (jobs.cutOff.length) tellPhone(jobs.cutOff.at(-1)!);
        else await push.resume();
      })
      .catch((e) => console.error(`[core] remote: ${(e as Error).message}`));
  }
  return { server, sessions, accounts, mcp, ais: added, prs, remote, jobs, push, runs };
}

/** `mcp.save`'s parameters. A refusal names the field, never what is in it. */
function mcpInput(p: Record<string, unknown>): McpServerInput {
  const wrong = (field: string): never => {
    throw new RpcFailure(ErrorCodes.InvalidParams, `${field} is missing or of the wrong kind`);
  };
  const str = (v: unknown, field: string): string => (typeof v === "string" ? v : wrong(field));
  if (!Array.isArray(p.vars)) return wrong("vars");
  const vars = p.vars.map((v) => {
    const o = params(v);
    return { name: str(o.name, "vars.name"), secret: o.secret !== false, ...(o.value === undefined ? {} : { value: str(o.value, "vars.value") }) };
  });
  const base = { name: str(p.name, "name"), vars, ...(p.id === undefined ? {} : { id: str(p.id, "id") }) };
  if (p.type === "stdio") return { ...base, type: "stdio", command: str(p.command, "command"), args: Array.isArray(p.args) ? p.args.map((a) => str(a, "args")) : wrong("args") };
  if (p.type === "http") return { ...base, type: "http", ...(p.url === undefined ? {} : { url: str(p.url, "url") }) };
  return wrong("type");
}

function params(p: unknown): Record<string, unknown> {
  return typeof p === "object" && p !== null ? (p as Record<string, unknown>) : {};
}

/** The AI of an away job; not said: Claude. */
function jobCli(p: unknown): JobCli {
  const { cli = "claude" } = params(p);
  if (!isJobCli(cli)) throw new RpcFailure(ErrorCodes.InvalidParams, `cli must be one of: ${JOB_CLIS.join(", ")}`);
  return cli;
}

/** `job.start`: a goal and 1–5 criteria. */
function startJob(q: Record<string, unknown>): Parameters<Jobs["start"]>[0] {
  const bad = (what: string) => new RpcFailure(ErrorCodes.InvalidParams, what);
  const goal = text(q.goal, "goal").trim();
  if (!goal || goal.length > 20_000) throw bad("goal must be 1 to 20000 characters");
  const criteria = (Array.isArray(q.criteria) ? q.criteria : []).map((c) => (typeof c === "string" ? c.trim() : ""));
  if (criteria.length < 1 || criteria.length > 5 || criteria.some((c) => !c || c.length > 500)) throw bad("criteria must be 1 to 5 texts of at most 500 characters");
  if (q.effort !== undefined && !["low", "medium", "high", "xhigh", "max"].includes(q.effort as string)) throw bad("unknown effort");
  return {
    workspace: text(q.workspace, "workspace"),
    goal,
    criteria,
    cli: jobCli(q),
    ...(typeof q.title === "string" && q.title.trim() ? { title: q.title } : {}),
    ...(typeof q.model === "string" && q.model ? { model: q.model } : {}),
    ...(q.effort !== undefined ? { effort: q.effort as Effort } : {}),
  };
}

/** Terminal columns/rows: a positive number (capped so a bad value cannot ask node-pty for a huge grid). */
function termSize(v: unknown, fallback: number): number {
  return typeof v === "number" && v > 0 ? Math.min(Math.floor(v), 1000) : fallback;
}

function text(v: unknown, name: string): string {
  if (typeof v !== "string" || !v) throw new RpcFailure(ErrorCodes.InvalidParams, `${name} is required`);
  return v;
}
