// Which AIs count as signed out (T-437.2): what the login says, the looks beside `ai.list`, and who hears of it.
import { mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { RpcClient } from "../api/jsonrpc.js";
import { memoryPair } from "../api/transport.js";
import { VerifyNeeded } from "../backends/types.js";
import { createCoreWithSessions } from "../core.js";
import { fakeInfo } from "../testing/fakeInfo.js";
import { CodexHomes } from "./codexHome.js";
import { SignedOut } from "./signedOut.js";
import { ClaudeSlot, CodexSlot, type CredentialSlot, type SharedWho } from "./slots.js";
import { ClaudeHomes } from "./claudeHome.js";
import { Vault } from "./vault.js";

const tmp = (p: string) => mkdtempSync(path.join(os.tmpdir(), p));

describe("the login of the terminal", () => {
  const codex = (env: NodeJS.ProcessEnv = {}) => {
    const main = tmp("so-codex-");
    const all = { CODEX_HOME: main, SILENCE_CODEX_ACCOUNTS: tmp("so-root-"), ...env };
    const dir = tmp("so-data-");
    return { main, slot: new CodexSlot(dir, new CodexHomes(dir, all), all) };
  };

  it("Codex without auth.json is signed out, not when it answers by other means", async () => {
    expect(await codex().slot.sharedWho()).toEqual({ signedOut: true });
    expect(await codex({ CODEX_API_KEY: "k" }).slot.sharedWho()).toEqual({});
    expect(await codex({ CODEX_ACCESS_TOKEN: "k" }).slot.sharedWho()).toEqual({});
    expect(await codex({ OPENAI_API_KEY: "k" }).slot.sharedWho()).toEqual({});
    const t = codex();
    writeFileSync(path.join(t.main, "config.toml"), 'model = "m"\nmodel_provider = "mine"\n');
    expect(await t.slot.sharedWho()).toEqual({});
    writeFileSync(path.join(t.main, "config.toml"), 'model_provider = "openai"\n');
    expect(await t.slot.sharedWho()).toEqual({ signedOut: true });
  });

  it("Claude is asked again when a kept answer will not do", async () => {
    const dir = tmp("so-data-");
    let loggedIn = false;
    let asked = 0;
    const slot = new ClaudeSlot(dir, new ClaudeHomes(dir, {}), {}, async () => (asked++, loggedIn ? { loggedIn, email: "a@x.invalid" } : { loggedIn }));
    expect(await slot.sharedWho()).toEqual({ signedOut: true });
    loggedIn = true;
    expect(await slot.sharedWho()).toEqual({ signedOut: true });
    expect(await slot.sharedWho(true)).toMatchObject({ email: "a@x.invalid" });
    await slot.sharedWho();
    expect(asked).toBe(2);
  });
});

describe("SignedOut", () => {
  it("an answer from before a change is not believed, and nobody knowing changes nothing", async () => {
    const answers: Array<(x: boolean | undefined) => void> = [];
    const fresh: boolean[] = [];
    let changed = 0;
    const s = new SignedOut({ clis: ["a"], ask: (_cli, f) => (fresh.push(f), new Promise((r) => answers.push(r))), changed: () => changed++ });
    const all = s.lookAll();
    void s.look("a");
    answers[0]!(true);
    await vi.waitFor(() => expect(answers).toHaveLength(2));
    answers[1]!(false);
    await all;
    expect([s.has("a"), changed]).toEqual([false, 0]);

    const two = s.look("a");
    answers[2]!(true);
    await two;
    expect([s.has("a"), changed]).toEqual([true, 1]);
    const three = s.look("a");
    answers[3]!(undefined);
    await three;
    expect([s.has("a"), changed]).toEqual([true, 1]);
    expect(fresh).toEqual([true, true, false, true]);
    await s.look("nobody");
    expect(answers).toHaveLength(4);
  });
});

describe("ai.list", () => {
  function setup(cli: "codex" | "agy" = "codex", fails = new Error("no")) {
    const ctl: { who: SharedWho | Error; used: Buffer | null; shared: boolean; installed: boolean } = { who: { signedOut: true }, used: null, shared: true, installed: true };
    const slot: CredentialSlot = {
      cli,
      unsupported: null,
      read: async () => ctl.used,
      write: async () => {},
      identity: () => null,
      usesShared: async () => ctl.shared,
      useShared: async () => {},
      sharedWho: async () => {
        if (ctl.who instanceof Error) throw ctl.who;
        return ctl.who;
      },
    };
    const info = fakeInfo(cli);
    const core = createCoreWithSessions({
      host: "test", dataDir: tmp("so-core-"), home: tmp("so-home-"), vault: new Vault(),
      accounts: { slots: { [cli]: slot }, gate: { graceMs: 100, settleMs: 0 }, killTree: async () => {} },
      sessions: { backends: { [cli]: { info, start: async () => Promise.reject(fails), oneShot: async () => Promise.reject(fails), installed: async () => ctl.installed } as never }, listExternal: async () => [], snapshot: async () => null },
    });
    const client = (origin?: "remote") => {
      const [a, b] = memoryPair();
      core.server.attach(a, origin ? { origin } : {});
      return new RpcClient(b);
    };
    return { ctl, client, core };
  }
  type List = { ais: Array<{ signedOut?: true }> };

  it("tells Studio when it is found out, and when it is over", async () => {
    const t = setup();
    const studio = t.client();
    const told: List[] = [];
    studio.onNotification((m, p) => m === "ai.changed" && told.push(p as List));
    // Who asks has the news in the answer when the look was over by then, else as `ai.changed`.
    const ask = async () => void told.push(await studio.call<List>("ai.list"));
    await ask();
    await vi.waitFor(() => expect(told.at(-1)?.ais[0]!.signedOut).toBe(true));
    t.ctl.who = { email: "a@x.invalid" };
    await ask();
    await vi.waitFor(() => expect(told.at(-1)?.ais[0]!.signedOut).toBeUndefined());
  });

  it("the phone gets the answer at once, and no name", async () => {
    const t = setup();
    const phone = t.client("remote");
    expect((await phone.call<List>("ai.list")).ais[0]!.signedOut).toBe(true);
    t.ctl.who = { email: "a@x.invalid" };
    const list = await phone.call<List>("ai.list");
    expect(list.ais[0]!.signedOut).toBeUndefined();
    expect(JSON.stringify(list)).not.toContain("x.invalid");
    // Signed out again on the computer: the next time it asks, not the one after.
    t.ctl.who = { signedOut: true };
    expect((await phone.call<List>("ai.list")).ais[0]!.signedOut).toBe(true);
  });

  it.each([
    ["nothing known", (c) => (c.who = {})],
    ["its program is not installed", (c) => (c.installed = false)],
    ["the question failed", (c) => (c.who = new Error("no"))],
    ["an account of Settings in use", (c) => ((c.shared = false), (c.used = Buffer.from("x")))],
  ] as Array<[string, (c: ReturnType<typeof setup>["ctl"]) => void]>)("says nothing: %s", async (_name, change) => {
    const t = setup();
    change(t.ctl);
    expect((await t.client("remote").call<List>("ai.list")).ais[0]!.signedOut).toBeUndefined();
  });

  it("an account that waits to be verified is not called signed out, though agy may say so", async () => {
    const t = setup("agy", new VerifyNeeded("verify", {}));
    const phone = t.client("remote");
    expect((await phone.call<List>("ai.list")).ais[0]!.signedOut).toBe(true);
    await t.client().call("accounts.verify_check", { cli: "agy" });
    const ai = (await phone.call<List>("ai.list")).ais[0]!;
    expect(ai).toMatchObject({ needsVerify: true });
    expect(ai.signedOut).toBeUndefined();
  });

  it("no account in use and not the terminal either: signed out", async () => {
    const t = setup();
    t.ctl.shared = false;
    expect((await t.client("remote").call<List>("ai.list")).ais[0]!.signedOut).toBe(true);
  });
});
