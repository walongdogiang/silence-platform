// The table of roles (T-413): what is kept, who may see it, and which AI a call goes to.
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { RpcClient } from "../api/jsonrpc.js";
import { memoryPair } from "../api/transport.js";
import type { Backend } from "../backends/types.js";
import { createCoreWithSessions } from "../core.js";
import { fakeInfo } from "../testing/fakeInfo.js";
import { parsePick, resolveTarget, Roles, Targets, withTarget } from "./roles.js";

const tmp = () => mkdtempSync(path.join(os.tmpdir(), "roles-"));
const CODEX = { cli: "codex", model: "gpt-x", effort: "high" } as const;

describe("Roles", () => {
  it("keeps what was set over a restart, each role by itself", async () => {
    const dir = tmp();
    const r = new Roles(dir);
    expect(r.view()).toEqual({ roles: {} });
    await Promise.all([r.set("review", CODEX), r.set("research", { cli: "agy" })]);
    expect(new Roles(dir).view()).toEqual({ roles: { review: CODEX, research: { cli: "agy" } } });
    await r.set("review", null);
    expect(new Roles(dir).view()).toEqual({ roles: { research: { cli: "agy" } } });
  });

  it("handing over on its own is off at first, stays with the AI it was allowed for, and is for research only (T-414)", async () => {
    const dir = tmp();
    const r = new Roles(dir);
    await r.set("research", { cli: "codex" });
    expect(r.auto()).toBe(false);
    await r.set("research", { cli: "codex", auto: true });
    expect([r.auto(), new Roles(dir).auto()]).toEqual([true, true]);
    await r.set("research", CODEX); // another model
    expect(r.view().roles.research).toEqual({ ...CODEX, auto: true });
    await r.set("research", { cli: "agy" }); // another company
    expect(r.view().roles.research).toEqual({ cli: "agy" });
    await r.set("research", { cli: "agy", auto: true });
    await r.set("research", { cli: "agy", auto: false });
    expect(r.view().roles.research).toEqual({ cli: "agy" });
    await r.set("review", { cli: "agy", auto: true });
    expect(r.view().roles.review).toEqual({ cli: "agy" });
    writeFileSync(path.join(dir, "roles.json"), "{");
    expect(new Roles(dir).auto()).toBe(false);
  });

  it("a table that cannot be read gives no role an AI, says so, and is read once it can be", async () => {
    const dir = tmp();
    const file = path.join(dir, "roles.json");
    for (const bad of ["{", "[]", "null", '{"review":{"model":"m"}}', '{"review":{"cli":"codex","effort":"huge"}}']) {
      writeFileSync(file, bad);
      const r = new Roles(dir);
      expect(r.get("review"), bad).toBeUndefined();
      expect(r.view(), bad).toEqual({ roles: {}, broken: true });
    }
    const r = new Roles(dir);
    expect(r.view().broken).toBe(true);
    writeFileSync(file, JSON.stringify({ review: CODEX }));
    expect(r.get("review")).toEqual(CODEX);
    writeFileSync(file, "{");
    const again = new Roles(dir);
    await again.set("research", { cli: "agy" });
    expect(again.view()).toEqual({ roles: { research: { cli: "agy" } } });
  });

  it("a pick names an AI; auto and nothing are its defaults", () => {
    expect(parsePick({ cli: "codex", model: "auto", effort: "auto" })).toEqual({ cli: "codex" });
    expect(parsePick({ cli: "codex", model: "", more: 1 })).toEqual({ cli: "codex" });
    for (const bad of [null, "codex", {}, { cli: "" }, { cli: " x" }, { cli: "codex", model: 3 }, { cli: "codex", effort: "huge" }, { cli: "codex", auto: "yes" }, { cli: "x".repeat(201) }]) expect(parsePick(bad), JSON.stringify(bad)).toBeNull();
  });
});

describe("resolveTarget", () => {
  const roles = { get: (r: string) => (r === "review" ? CODEX : undefined) };

  it("the AI that is named, else the one of the role, else the one that asks", () => {
    expect(resolveTarget({}, "claude", roles)).toEqual({ role: "review", ...CODEX, picked: true });
    expect(resolveTarget({ role: "research" }, "claude", roles)).toEqual({ role: "research", cli: "claude" });
    expect(resolveTarget({ cli: "agy" }, "claude", roles)).toEqual({ role: "review", cli: "agy" });
    // Named, and it is the one of the role: as the user set it.
    expect(resolveTarget({ cli: "codex" }, "claude", roles)).toEqual({ role: "review", ...CODEX, picked: true });
  });

  it("what the user sees names the AI and model that will run, also inside the envelope of a CLI, and no model the AI made up", () => {
    const see = (args: Record<string, unknown>, shown?: Record<string, unknown>) => withTarget(args, resolveTarget(args, "claude", roles), shown);
    expect(see({ goal: "g" })).toEqual({ goal: "g", cli: "codex", model: "gpt-x" });
    expect(see({ goal: "g", cli: "agy" })).toEqual({ goal: "g", cli: "agy" });
    expect(see({ goal: "g" }, { arguments: { goal: "g" } })).toEqual({ arguments: { goal: "g" }, cli: "codex", model: "gpt-x" });
    expect(see({ goal: "g", cli: "agy", model: "made-up" })).toEqual({ goal: "g", cli: "agy" });
    expect(see({ goal: "g", cli: "agy", model: "made-up" }, { arguments: { goal: "g", cli: "agy", model: "made-up" } })).toEqual({ arguments: { goal: "g", cli: "agy" } });
  });
});

describe("Targets", () => {
  it("a call goes to the AI it had at the gate, whatever the table says by then; the next one follows the table", () => {
    let cli = "codex";
    const t = new Targets({ get: () => ({ cli }) });
    t.settle("c", "1", { goal: "g" }, "claude");
    cli = "agy";
    t.settle("c", "1", { goal: "g" }, "claude"); // asked about twice: still the same call
    expect(t.shown("c", "1", { goal: "g" }, "claude").cli).toBe("codex");
    expect(t.shown("c", "other-id", { goal: "g" }, "claude").cli).toBe("codex");
    t.allow("c", "1", { goal: "g" });
    // Claude's CLI drops what the tool does not take.
    expect(t.take("c", { goal: "g", scope: undefined }, "claude")!.cli).toBe("codex");
    // The step of the same call made again may come before that is at the gate: not the AI of the one that ran.
    expect(t.shown("c", "2", { goal: "g" }, "claude").cli).toBe("agy");
    t.settle("c", "2", { goal: "g" }, "claude");
    t.allow("c", "2", { goal: "g" });
    expect(t.take("c", { goal: "g" }, "claude")!.cli).toBe("agy");
  });

  it("an allowed call that never ran (agy ends its prompt early) does not stand in for the same call allowed later", () => {
    let cli = "codex";
    const t = new Targets({ get: () => ({ cli }) });
    for (const id of ["1", "2"]) {
      t.settle("c", id, { goal: "g" }, "claude");
      t.allow("c", id, { goal: "g" });
      cli = "agy";
    }
    expect(t.shown("c", "2", { goal: "g" }, "claude").cli).toBe("agy");
    expect(t.take("c", { goal: "g" }, "claude")!.cli).toBe("agy");
  });

  it("a run that is not the one that was allowed is refused; refused and old calls count for nothing", () => {
    const t = new Targets({ get: () => undefined });
    t.settle("c", "1", { goal: "a" }, "claude"); // the user said no
    t.settle("c", "2", { goal: "b" }, "claude");
    t.allow("c", "2", { goal: "b" });
    expect(t.take("c", { goal: "a" }, "claude")).toBeNull();
    expect(t.take("c", { goal: "b", cli: "codex" }, "claude")).toBeNull();
    expect(t.take("other", { goal: "a" }, "claude")).toEqual({ role: "review", cli: "claude" });
    t.forget("c");
    expect(t.take("c", { goal: "a" }, "claude")).toEqual({ role: "review", cli: "claude" });
  });
});

describe("role.list, role.set", () => {
  const fake = (id: string, setModel: boolean): Backend => {
    const info = fakeInfo(id);
    return { info: { ...info, capabilities: { ...info.capabilities, setModel } }, start: async () => Promise.reject(new Error("not started here")) };
  };
  function setup() {
    const dataDir = tmp();
    const core = createCoreWithSessions({ host: "test", dataDir, home: tmp(), sessions: { backends: { claude: fake("claude", true), plain: fake("plain", false) }, listExternal: async () => [], snapshot: async () => null, claudeDir: tmp() } });
    const client = (origin?: "remote") => {
      const [a, b] = memoryPair();
      core.server.attach(a, ...(origin ? [{ origin }] : []));
      return new RpcClient(b);
    };
    return { dataDir, client };
  }

  it("Studio sets a role to an AI that is there; an AI whose model cannot be picked keeps none", async () => {
    const t = setup();
    const c = t.client();
    expect(await c.call("role.set", { role: "review", pick: { cli: "claude", model: "opus", effort: "high" } })).toEqual({ roles: { review: { cli: "claude", model: "opus", effort: "high" } } });
    await c.call("role.set", { role: "research", pick: { cli: "plain", model: "m" } });
    expect(await c.call("role.list", {})).toMatchObject({ roles: { research: { cli: "plain" } } });
    expect(JSON.parse(readFileSync(path.join(t.dataDir, "roles.json"), "utf8")).research).toEqual({ cli: "plain" });
    expect(await c.call("role.set", { role: "research", pick: { cli: "plain", model: "m", auto: true } })).toMatchObject({ roles: { research: { cli: "plain", auto: true } } });
    await c.call("role.set", { role: "research", pick: { cli: "plain", auto: false } });
    for (const bad of [{ role: "boss", pick: null }, { role: "review" }, { role: "review", pick: { cli: "gone" } }, { role: "review", pick: { cli: "constructor" } }]) await expect(c.call("role.set", bad), JSON.stringify(bad)).rejects.toThrow();
    expect(await c.call("role.set", { role: "review", pick: null })).toEqual({ roles: { research: { cli: "plain" } } });
  });

  it("of two choices made in a row the later one stays, also when looking up the first AI takes longer", async () => {
    const dataDir = tmp();
    const slow: Backend = { ...fake("claude", true), installed: () => new Promise((r) => setTimeout(() => r(true), 100)) };
    const core = createCoreWithSessions({ host: "test", dataDir, home: tmp(), sessions: { backends: { claude: slow }, listExternal: async () => [], snapshot: async () => null, claudeDir: tmp() } });
    const [a, b] = memoryPair();
    core.server.attach(a);
    const c = new RpcClient(b);
    await Promise.all([c.call("role.set", { role: "review", pick: { cli: "claude" } }), c.call("role.set", { role: "review", pick: null })]);
    expect(new Roles(dataDir).view()).toEqual({ roles: {} });
    // One that is refused does not hold up the next.
    const bad = c.call("role.set", { role: "review", pick: { cli: "gone" } });
    await Promise.all([expect(bad).rejects.toThrow("unknown AI"), c.call("role.set", { role: "review", pick: { cli: "claude" } })]);
    expect(new Roles(dataDir).view()).toEqual({ roles: { review: { cli: "claude" } } });
  });

  it("handing over on its own can be turned off also when that AI is gone (T-414)", async () => {
    const t = setup();
    writeFileSync(path.join(t.dataDir, "roles.json"), JSON.stringify({ research: { cli: "gone", model: "m", auto: true } }));
    const c = t.client();
    await expect(c.call("role.set", { role: "research", pick: { cli: "gone", auto: true } })).rejects.toThrow("unknown AI");
    expect(await c.call("role.set", { role: "research", pick: { cli: "gone", model: "m", auto: false } })).toEqual({ roles: { research: { cli: "gone", model: "m" } } });
    await expect(c.call("role.set", { role: "review", pick: { cli: "gone", auto: false } })).rejects.toThrow("unknown AI");
  });

  it("the phone neither reads nor changes the table", async () => {
    const t = setup();
    const c = t.client("remote");
    await expect(c.call("role.list", {})).rejects.toThrow("local clients only");
    await expect(c.call("role.set", { role: "review", pick: { cli: "claude" } })).rejects.toThrow("local clients only");
    expect(existsSync(path.join(t.dataDir, "roles.json"))).toBe(false);
  });
});
