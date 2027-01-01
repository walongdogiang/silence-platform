// Switching the account of open chats where the login is a file that is swapped (T-227; agy does so, Codex did until T-418.1 and lends its
// name here): only when the CLI is idle, every handle is closed and the next turn resumes; the login in use is saved back first.
import { mkdtempSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { RpcClient } from "../api/jsonrpc.js";
import { memoryPair } from "../api/transport.js";
import type { Backend, StartOptions } from "../backends/types.js";
import { createCoreWithSessions } from "../core.js";
import { Vault } from "../accounts/vault.js";
import { codexWho, type CredentialSlot, type Identity } from "../accounts/slots.js";
import type { ClientEvent } from "./manager.js";
import { fakeInfo } from "../testing/fakeInfo.js";

const tmp = (p: string) => mkdtempSync(path.join(os.tmpdir(), p));
const jwt = (claims: Record<string, unknown>) => `h.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.sig`;
const auth = (email: string, n = 0) => JSON.stringify({ tokens: { id_token: jwt({ email }), access_token: `AT-${email}-${n}`, refresh_token: `RT-${email}-${n}`, account_id: `acc-${email}` } });

class FileSlot implements CredentialSlot {
  readonly cli = "codex";
  readonly unsupported = null;
  constructor(private readonly home: string) {}
  read(): Promise<Buffer | null> {
    return readFile(path.join(this.home, "auth.json")).catch(() => null);
  }
  async write(data: Buffer): Promise<void> {
    await writeFile(path.join(this.home, "auth.json"), data);
  }
  identity(data: Buffer): Identity | null {
    return codexWho(data);
  }
}

interface Started {
  opts: StartOptions;
  closed: boolean;
}

/** Codex stand-in; `slow` holds each answer until released. */
function fakeCodex(o: { slow?: boolean } = {}) {
  const started: Started[] = [];
  const ctl = { failStarts: 0 };
  const release: Array<() => void> = [];
  let n = 0;
  const backend: Backend = {
    info: fakeInfo("codex"),
    start: async (opts, hooks) => {
      if (ctl.failStarts > 0) {
        ctl.failStarts--;
        throw new Error("codex failed to start");
      }
      const st: Started = { opts, closed: false };
      started.push(st);
      const session = opts.resume?.backendSessionId ?? `codex-s${started.length}`;
      return {
        send: async () => {
          const answer = () => {
            hooks.emit({ type: "ready", backendSessionId: session, model: "m", tools: [], backendVersion: "0", auth: { source: "none" } });
            const k = ++n;
            hooks.emit({ type: "message", role: "assistant", content: [{ type: "text", text: `answer ${k}` }], messageId: `m${k}` });
            hooks.emit({ type: "turn.end", stop: "completed", durationMs: 1 });
          };
          if (o.slow) release.push(answer);
          else setTimeout(answer, 1);
        },
        interrupt: async () => {},
        close: async () => void (st.closed = true),
      };
    },
  };
  return { backend, started, release, ctl };
}

function setup(o: { slow?: boolean; slot?: (home: string) => FileSlot; origin?: "remote" } = {}) {
  const codex = fakeCodex(o);
  const home = tmp("acc-codexhome-");
  const vault = new Vault();
  vault.setKey(randomBytes(32));
  const slot = o.slot?.(home) ?? new FileSlot(home);
  const dataDir = tmp("acc-data-");
  const core = createCoreWithSessions({
    host: "test",
    dataDir,
    home: tmp("acc-home-"),
    vault,
    accounts: { slots: { codex: slot }, gate: { graceMs: 200, settleMs: 0 }, killTree: async () => {} },
    sessions: { backends: { codex: codex.backend }, listExternal: async () => [], snapshot: async () => null, claudeDir: tmp("acc-claude-") },
  });
  const [a, b] = memoryPair();
  core.server.attach(a, o.origin ? { origin: o.origin } : {});
  const client = new RpcClient(b);
  const events: ClientEvent[] = [];
  const waiters: Array<() => void> = [];
  client.onNotification((method, params) => {
    if (method !== "session.event") return;
    const ev = (params as { event: ClientEvent }).event;
    events.push(ev);
    if (ev.type === "done") waiters.shift()?.();
  });
  const turnDone = () => new Promise<void>((r) => waiters.push(r));
  const turn = async (sid: string, text: string) => {
    const done = turnDone();
    await client.call("session.prompt", { session_id: sid, text, cli: "codex" });
    await done;
    await core.sessions.settle();
  };
  const open = async () => (await client.call<{ session_id: string }>("session.create", { workspace: tmp("acc-ws-"), backend: "codex" })).session_id;
  const file = path.join(home, "auth.json");
  /** Save account `email` into the store (as if added), returning its id. */
  const save = async (email: string) => (await core.accounts["o"].store.put("codex", { key: `codex:acc-${email}:${email}`, email }, Buffer.from(auth(email)))).id;
  return { core, client, codex, events, turn, turnDone, open, file, save, home };
}

type Listed = { clis: Array<{ cli: string; accounts: Array<{ id: string; label: string; email?: string; active: boolean }>; unsaved?: unknown; busy: number }> };

describe("accounts.switch (T-227)", () => {
  it("saves the login in use back into its entry, writes the target, and the list shows who is active", async () => {
    const t = setup();
    const a = await t.save("a@x");
    const b = await t.save("b@x");
    await writeFile(t.file, auth("a@x", 7)); // A refreshed its token since it was saved
    await t.client.call("accounts.switch", { cli: "codex", id: b });
    expect(JSON.parse(await readFile(t.file, "utf8")).tokens.account_id).toBe("acc-b@x");
    // A's entry holds the refreshed token, not the stale one.
    const { secret } = await t.core.accounts["o"].store.get("codex", a);
    expect(secret.toString()).toContain("RT-a@x-7");
    const listed = await t.client.call<Listed>("accounts.list");
    const codex = listed.clis.find((c) => c.cli === "codex")!;
    expect(codex.accounts.map((x) => [x.email, x.active])).toEqual([
      ["a@x", false],
      ["b@x", true],
    ]);
    expect(JSON.stringify(listed)).not.toMatch(/RT-|AT-/);
  });

  it("a login no entry matches is added, never dropped", async () => {
    const t = setup();
    const b = await t.save("b@x");
    await writeFile(t.file, auth("c@x"));
    await t.client.call("accounts.switch", { cli: "codex", id: b });
    const listed = await t.client.call<Listed>("accounts.list");
    expect(listed.clis.find((c) => c.cli === "codex")!.accounts.map((x) => x.email).sort()).toEqual(["b@x", "c@x"]);
  });

  it("refuses while a Codex turn runs, and leaves the login file alone", async () => {
    const t = setup({ slow: true });
    const b = await t.save("b@x");
    await writeFile(t.file, auth("a@x"));
    const sid = await t.open();
    const done = t.turnDone();
    await t.client.call("session.prompt", { session_id: sid, text: "hi", cli: "codex" });
    await expect(t.client.call("accounts.switch", { cli: "codex", id: b })).rejects.toThrow(/using codex/);
    expect(JSON.parse(await readFile(t.file, "utf8")).tokens.account_id).toBe("acc-a@x");
    t.codex.release.shift()!();
    await done;
  });

  it("closes open Codex chats; their next turn resumes the same Codex session", async () => {
    const t = setup();
    const b = await t.save("b@x");
    await writeFile(t.file, auth("a@x"));
    const sid = await t.open();
    await t.turn(sid, "first");
    expect(t.codex.started).toHaveLength(1);
    await t.client.call("accounts.switch", { cli: "codex", id: b });
    expect(t.codex.started[0]!.closed).toBe(true);
    await t.turn(sid, "second");
    expect(t.codex.started).toHaveLength(2);
    expect(t.codex.started[1]!.opts.resume?.backendSessionId).toBe("codex-s1");
  });

  it("a turn sent during the switch waits for it, then starts on the new login", async () => {
    let releaseWrite!: () => void;
    let writing!: () => void;
    const writeStarted = new Promise<void>((r) => (writing = r));
    const t = setup({
      slot: (home) => {
        const s = new FileSlot(home);
        const write = s.write.bind(s);
        s.write = async (data) => {
          writing();
          await new Promise<void>((r) => (releaseWrite = r));
          return write(data);
        };
        return s;
      },
    });
    const b = await t.save("b@x");
    await writeFile(t.file, auth("a@x"));
    const sid = await t.open();
    await t.turn(sid, "first");
    const switching = t.client.call("accounts.switch", { cli: "codex", id: b });
    await writeStarted;
    const done = t.turnDone();
    // The prompt call itself returns once the turn has started, i.e. after the switch.
    const prompted = t.client.call("session.prompt", { session_id: sid, text: "during", cli: "codex" });
    await new Promise((r) => setTimeout(r, 30));
    expect(t.codex.started).toHaveLength(1); // waiting at the gate
    releaseWrite();
    await switching;
    await prompted;
    await done;
    expect(t.codex.started).toHaveLength(2);
    expect(JSON.parse(await readFile(t.file, "utf8")).tokens.account_id).toBe("acc-b@x");
  });

  it("a failed write keeps the old login and opens the gate again", async () => {
    const t = setup({
      slot: (home) => {
        const s = new FileSlot(home);
        s.write = async () => {
          throw new Error("disk full");
        };
        return s;
      },
    });
    const b = await t.save("b@x");
    await writeFile(t.file, auth("a@x"));
    const sid = await t.open();
    await expect(t.client.call("accounts.switch", { cli: "codex", id: b })).rejects.toThrow(/disk full/);
    expect(JSON.parse(await readFile(t.file, "utf8")).tokens.account_id).toBe("acc-a@x");
    await t.turn(sid, "still works");
  });

  it("a reopen that fails leaves the chat to try again on the next turn", async () => {
    const t = setup();
    const b = await t.save("b@x");
    await writeFile(t.file, auth("a@x"));
    const sid = await t.open();
    await t.turn(sid, "first");
    await t.client.call("accounts.switch", { cli: "codex", id: b });
    t.codex.ctl.failStarts = 2; // the resume and the fresh start both fail
    await expect(t.client.call("session.prompt", { session_id: sid, text: "fails", cli: "codex" })).rejects.toThrow(/failed to start/);
    await t.turn(sid, "works again");
    expect(t.codex.started).toHaveLength(2);
    expect(t.codex.started[1]!.opts.resume?.backendSessionId).toBe("codex-s1");
  });

  it("the save-back after a turn never writes an unreadable login file over a saved one", async () => {
    const t = setup();
    const a = await t.save("a@x");
    await writeFile(t.file, '{"tokens": {"id_tok'); // caught half-written
    await t.core.accounts.saveBack("codex");
    expect((await t.core.accounts["o"].store.get("codex", a)).secret.toString()).toBe(auth("a@x"));
    await writeFile(t.file, auth("a@x", 3));
    await t.core.accounts.saveBack("codex");
    expect((await t.core.accounts["o"].store.get("codex", a)).secret.toString()).toContain("RT-a@x-3");
  });

  it("the login in use, logged in to again during a turn, is put in place after the turn", async () => {
    const t = setup({ slow: true });
    const a = await t.save("a@x");
    await writeFile(t.file, auth("a@x")); // the old login
    const sid = await t.open();
    const done = t.turnDone();
    await t.client.call("session.prompt", { session_id: sid, text: "long", cli: "codex" });
    await t.core.accounts["o"].store.put("codex", { key: "codex:acc-a@x:a@x", email: "a@x" }, Buffer.from(auth("a@x", 8)));
    t.core.accounts["fresh"].set("codex", a);
    await expect(t.client.call("accounts.switch", { cli: "codex", id: a })).rejects.toThrow(/using codex/);
    t.codex.release.shift()!();
    await done;
    await t.core.sessions.settle();
    // The save-back after the turn starts the switch by itself.
    await vi.waitFor(async () => expect(await readFile(t.file, "utf8")).toBe(auth("a@x", 8)), 5000);
    expect((await t.core.accounts["o"].store.get("codex", a)).secret.toString()).toBe(auth("a@x", 8));
  });

  it("remote clients cannot list or switch accounts", async () => {
    const t = setup({ origin: "remote" });
    await expect(t.client.call("accounts.list")).rejects.toThrow();
  });
});
