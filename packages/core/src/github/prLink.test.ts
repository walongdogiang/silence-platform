// T-101 end to end in the core: a chat's `gh pr create` links the PR it prints, `pr.list` subscribes the
// caller to `pr.changed`, a turn's end re-reads the chat's open PRs, deleting the chat unlinks it.
import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { RpcClient } from "../api/jsonrpc.js";
import { memoryPair } from "../api/transport.js";
import type { Backend, BackendHooks } from "../backends/types.js";
import { createCoreWithSessions } from "../core.js";
import type { ClientEvent } from "../sessions/manager.js";
import type { PrInfo } from "./prs.js";
import { fakeInfo } from "../testing/fakeInfo.js";

const tmp = (p: string) => mkdtempSync(path.join(os.tmpdir(), p));
const URL = "https://github.com/acme/app/pull/7";

function setup() {
  let hooks: BackendHooks | null = null;
  let sent: () => void = () => {};
  const backend: Backend = {
    info: fakeInfo("claude"),
    start: async (_o, h) => {
      hooks = h;
      return {
        send: async () => {
          h.emit({ type: "ready", backendSessionId: "b-1", model: "m", tools: [], backendVersion: "0", auth: { source: "none" } });
          sent();
        },
        interrupt: async () => {},
        close: async () => {},
      };
    },
  };
  const ghCalls: string[][] = [];
  let state = "OPEN";
  const core = createCoreWithSessions({
    host: "test",
    dataDir: tmp("prl-data-"),
    home: tmp("prl-home-"),
    gh: async (args) => {
      ghCalls.push(args);
      if (args[2]?.endsWith("/pull/404")) throw new Error("GraphQL: Could not resolve to a PullRequest with the number of 404.");
      return JSON.stringify({ number: 7, title: "feat: badge", state, isDraft: false, mergeable: "MERGEABLE", statusCheckRollup: [], additions: 3, deletions: 1 });
    },
    sessions: { backends: { claude: backend }, listExternal: async () => [], snapshot: async () => null, claudeDir: tmp("prl-claude-"), deleteBackend: async () => {} },
  });
  const [a, b] = memoryPair();
  core.server.attach(a);
  const client = new RpcClient(b);
  const changes: PrInfo[][] = [];
  const events: ClientEvent[] = [];
  client.onNotification((method, params) => {
    if (method === "pr.changed") changes.push((params as { prs: PrInfo[] }).prs);
    if (method === "session.event") events.push((params as { event: ClientEvent }).event);
  });
  const prompt = async (sid: string, text: string) => {
    const sending = new Promise<void>((r) => (sent = r));
    await client.call("session.prompt", { session_id: sid, text });
    await sending;
    return hooks!;
  };
  const until = async (pred: () => boolean) => {
    for (let i = 0; i < 200 && !pred(); i++) await new Promise((r) => setTimeout(r, 5));
    expect(pred()).toBe(true);
  };
  /** A client like the phone; without REMOTE_ALLOW, so the method's own check answers. */
  const remote = () => {
    const [c, d] = memoryPair();
    core.server.attach(c, { origin: "remote" });
    return new RpcClient(d);
  };
  return { core, client, remote, changes, events, ghCalls, prompt, until, setState: (s: string) => (state = s) };
}

describe("PRs linked to chats (T-101)", () => {
  it("links the URL gh pr create prints, re-reads at turn end, unlinks on delete", async () => {
    const t = setup();
    const ws = tmp("prl-ws-");
    const { session_id: sid } = await t.client.call<{ session_id: string }>("session.create", { workspace: ws });
    await expect(t.client.call("pr.list")).resolves.toEqual({ prs: [] });

    const h = await t.prompt(sid, "open the PR");
    h.emit({ type: "tool.start", callId: "v", name: "shell", args: { command: "gh pr view 3" } });
    h.emit({ type: "tool.end", callId: "v", ok: true, output: "https://github.com/acme/app/pull/3", untrusted: false });
    h.emit({ type: "tool.start", callId: "c", name: "shell", args: { command: "gh pr create --base main --body-file b.md" } });
    h.emit({ type: "tool.end", callId: "c", ok: true, output: `${URL}\n`, untrusted: false });
    await t.until(() => t.changes.some((l) => l[0]?.title === "feat: badge"));
    const listed = (await t.client.call<{ prs: PrInfo[] }>("pr.list")).prs;
    expect(listed).toEqual([expect.objectContaining({ url: URL, number: 7, repo: "acme/app", state: "open", sessions: [sid], additions: 3 })]);

    // The agent merges inside the turn; the turn's end reads it again.
    t.setState("MERGED");
    const before = t.ghCalls.length;
    h.emit({ type: "turn.end", stop: "interrupted", durationMs: 1 });
    await t.until(() => t.changes.at(-1)?.[0]?.state === "merged");
    expect(t.ghCalls.length).toBeGreaterThan(before);

    await t.client.call("session.delete", { session_ids: [sid] });
    await t.until(() => t.changes.at(-1)?.length === 0);
    expect((await t.client.call<{ prs: PrInfo[] }>("pr.list")).prs).toEqual([]);
    t.core.prs.stop();
  });
});

describe("PRs of a chat that cannot be opened again", () => {
  it("go with a message to the chat made in its place (T-101), not with a fork, which leaves the chat in the list (T-383)", async () => {
    const t = setup();
    const ws = tmp("prl-gone-");
    await t.core.prs.link("gone", { url: URL, repo: "acme/app", number: 7 });
    const owners = async () => (await t.client.call<{ prs: PrInfo[] }>("pr.list")).prs.map((p) => p.sessions);
    await expect(t.client.call("session.create", { workspace: ws, reopen_session_id: "gone", only_reopen: true })).rejects.toThrow(/not there any more/);
    expect(await owners()).toEqual([["gone"]]);
    const { session_id } = await t.client.call<{ session_id: string }>("session.create", { workspace: ws, reopen_session_id: "gone" });
    expect(await owners()).toEqual([[session_id]]);
    t.core.prs.stop();
  });
});

describe("PRs attached by hand (T-194)", () => {
  it("attaches a PR of the chat folder's GitHub repo, refuses other links and stores nothing for them", async () => {
    const t = setup();
    const ws = tmp("prl-repo-");
    const git = (...a: string[]) => execFileSync("git", a, { cwd: ws, stdio: "ignore" });
    git("init", "-q");
    git("remote", "add", "origin", "https://github.com/acme/app.git");
    const { session_id: sid } = await t.client.call<{ session_id: string }>("session.create", { workspace: ws });
    await t.client.call("pr.list");
    const attach = (url: string, session_id = sid) => t.client.call<{ ok: boolean; reason?: string; repos?: string[]; already?: true }>("pr.attach", { session_id, url });

    await expect(attach("acme/app#7")).resolves.toEqual({ ok: false, reason: "invalid_url" });
    await expect(attach("https://github.com/other/lib/pull/7")).resolves.toEqual({ ok: false, reason: "other_repo", repos: ["acme/app"] });
    await expect(attach("https://github.com/acme/app/pull/404")).resolves.toEqual({ ok: false, reason: "not_found" });
    expect((await t.client.call<{ prs: PrInfo[] }>("pr.list")).prs).toEqual([]);

    await expect(attach("github.com/acme/app/pull/7/files")).resolves.toMatchObject({ ok: true, pr: { url: URL, number: 7, title: "feat: badge", sessions: [sid] } });
    await t.until(() => t.changes.at(-1)?.[0]?.url === URL);
    await expect(attach(URL)).resolves.toMatchObject({ ok: true, already: true });
    expect((await t.client.call<{ prs: PrInfo[] }>("pr.list")).prs).toHaveLength(1);

    const plain = tmp("prl-plain-");
    const { session_id: other } = await t.client.call<{ session_id: string }>("session.create", { workspace: plain });
    await expect(attach(URL, other)).resolves.toEqual({ ok: false, reason: "no_repo" });
    await expect(attach(URL, "nope")).resolves.toEqual({ ok: false, reason: "no_folder" });

    // Detached by hand (T-259): gone for this chat, only read commands reached gh, and the link attaches again.
    const detach = (client: RpcClient, params: unknown = { session_id: sid, url: URL }) => client.call<{ detached: boolean }>("pr.detach", params);
    await expect(detach(t.remote())).rejects.toThrow(/local clients only/);
    await expect(detach(t.client, { session_id: sid })).rejects.toThrow(/url/);
    expect((await t.client.call<{ prs: PrInfo[] }>("pr.list")).prs).toHaveLength(1);
    await expect(detach(t.client)).resolves.toEqual({ detached: true });
    await t.until(() => t.changes.at(-1)?.length === 0);
    await expect(detach(t.client)).resolves.toEqual({ detached: false });
    await expect(attach(URL)).resolves.toMatchObject({ ok: true, pr: { url: URL, sessions: [sid] } });
    expect(t.ghCalls.every((c) => c[0] === "pr" && c[1] === "view")).toBe(true);
    t.core.prs.stop();
  });
});
