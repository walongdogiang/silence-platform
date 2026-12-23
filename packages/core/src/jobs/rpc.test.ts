import { writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { RpcClient } from "../api/jsonrpc.js";
import { REMOTE_ALLOW } from "../api/remote.js";
import { memoryPair } from "../api/transport.js";
import { createCoreWithSessions } from "../core.js";
import { done, fakeClaude, fakeSandbox, git, IDLE_CLAUDE, repoWith } from "./jobs.testkit.js";

vi.setConfig({ testTimeout: 120_000 });

function core(fake = true) {
  const f = fakeSandbox();
  writeFileSync(path.join(f.root, "claude.mjs"), IDLE_CLAUDE);
  const claude = path.join(f.base, "claude.exe");
  writeFileSync(claude, "x");
  const ai = fakeClaude([(t) => (t.write("a.txt", "two\n"), done())]);
  const c = createCoreWithSessions({
    host: "test",
    dataDir: f.dataDir,
    home: path.join(f.base, "home"),
    remote: false,
    sessions: { claudeDir: path.join(f.base, "none") },
    ...(fake ? { jobs: { sandbox: { command: f.command, root: f.root, gitDir: f.gitDir, userDir: path.join(f.base, "user") }, tools: { claude, pnpm: null }, port: 0, queryFn: ai.queryFn } } : {}),
  });
  const [a, b] = memoryPair();
  c.server.attach(b);
  return { f, c, ai, client: new RpcClient(a), root: repoWith({ "a.txt": "one\n" }) };
}

describe("job.*", () => {
  it("gives a job, tells how it goes, and shows the result", async () => {
    const { client, root } = core();
    const changed: Array<{ id: string; job?: { state: string } }> = [];
    client.onNotification((m, p) => m === "job.changed" && changed.push(p as never));
    expect(await client.call("job.list")).toEqual({ jobs: [] });
    expect(await client.call("job.check", { workspace: root })).toMatchObject({ ready: true, uncommitted: 0, checks: "none" });
    const { id } = (await client.call("job.start", { workspace: root, goal: "Do it", criteria: ["works"], effort: "low", model: "haiku" })) as { id: string };
    expect(await client.call("session.running"), "quitting Studio asks first").toEqual({ count: 0, jobs: 1 });
    await vi.waitFor(() => expect(changed.at(-1)?.job?.state).toBe("done"), { timeout: 100_000, interval: 100 });
    expect(await client.call("session.running")).toEqual({ count: 0, jobs: 0 });
    const got = (await client.call("job.get", { id })) as { job: { result: { commit: string } }; watch: unknown[] };
    expect(got.watch).toEqual([]);
    expect(await client.call("job.diff", { id, index: 0 })).toEqual({ diff: expect.stringContaining("+two") as string });
    await expect(client.call("job.diff", { id, index: "0" })).rejects.toMatchObject({ message: "index is required" });
    expect(await client.call("job.branch", { id, name: "job/do-it" })).toEqual({ branch: "job/do-it" });
    await expect(client.call("job.branch", { id, name: "Main" })).rejects.toMatchObject({ message: expect.stringContaining("already there") as string });
    expect(git(root, "rev-parse", `refs/silence/jobs/${id}`)).toBe(got.job.result.commit);
    expect(((await client.call("job.list")) as { jobs: unknown[] }).jobs).toEqual([expect.objectContaining({ id, state: "done", model: "haiku", effort: "low", checks: "unchecked", result: expect.objectContaining({ files: 1, finished: true }) as unknown })]);
    expect(await client.call("job.discard", { id })).toEqual({ ok: true });
    expect(git(root, "rev-parse", "job/do-it"), "the branch stays").toBe(got.job.result.commit);
    expect(changed.at(-1)).toEqual({ id, gone: true });
    expect(git(root, "for-each-ref", "refs/silence")).toBe("");
  });

  it("refuses orders that make no sense, and says why a job cannot start", async () => {
    const { client, root, f } = core();
    const start = (o: Record<string, unknown>) => client.call("job.start", { workspace: root, goal: "g", criteria: ["c"], ...o }).then(() => "ok", (e: { message: string }) => e.message);
    expect(await start({ criteria: [] })).toContain("1 to 5");
    expect(await start({ criteria: ["1", "2", "3", "4", "5", "6"] })).toContain("1 to 5");
    expect(await start({ criteria: ["a", " "] })).toContain("1 to 5");
    expect(await start({ goal: "  " })).toContain("goal");
    expect(await start({ effort: "extreme" })).toContain("effort");
    f.behave({ status: { state: "not_installed" } });
    const e = await client.call("job.start", { workspace: root, goal: "g", criteria: ["c"] }).then(() => null, (x: unknown) => x);
    expect(e).toMatchObject({ data: { problems: [{ code: "sandbox_missing" }] } });
  });

  it("is closed to remote clients", async () => {
    const { c, root } = core();
    const [a, b] = memoryPair();
    c.server.attach(b, { origin: "remote", allow: REMOTE_ALLOW });
    const phone = new RpcClient(a);
    for (const m of ["job.check", "job.start", "job.list", "job.get", "job.diff", "job.branch", "job.stop", "job.discard"]) await expect(phone.call(m, { workspace: root, id: "x" }), m).rejects.toThrow();
  });

  it("never touches the installed sandbox from a test core", async () => {
    const { client, root } = core(false);
    expect(await client.call("job.check", { workspace: root })).toMatchObject({ ready: false, problems: [{ code: "sandbox_missing" }] });
  });
});
