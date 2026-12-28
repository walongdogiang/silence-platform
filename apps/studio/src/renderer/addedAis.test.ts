// Settings → AIs (T-367.8): the command line, what is said of an answer, and checks that go on without the page.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AddedAi, AiCheck } from "./types";

const AI: AddedAi = { id: "acp-nova", name: "Nova", command: "nova", args: ["acp"], usable: false };
const check = (c: Partial<AiCheck>): AiCheck => ({ result: "ok", at: "2026-12-28T00:00:00Z", version: "1", ...c });
const CLAUDE = { id: "claude", name: "Claude", installed: true, features: {} };

/** The module as when the page was just loaded, with a core that answers `ai.*` as told. */
async function page(answers: Record<string, () => unknown>, added: AddedAi[] = [AI]) {
  vi.resetModules();
  const list = { now: added };
  vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {} });
  vi.stubGlobal("window", { silence: { rpcResult: async (m: string) => answers[m]!(), rpc: async () => ({ ais: [CLAUDE], default: "claude", added: list.now }) } });
  const ais = await import("./ais");
  const m = await import("./addedAis");
  ais.setAis({ ais: [CLAUDE], default: "claude", added });
  let state: import("./addedAis").CheckState | undefined;
  const react = await import("react-dom/server");
  const { createElement } = await import("react");
  const checks = () => (react.renderToString(createElement(() => ((state = m.useChecks()), null))), state!);
  return { ...m, ais, list, checks };
}
beforeEach(() => vi.unstubAllGlobals());

describe("the command as one line", () => {
  it("is parted like in a terminal of Windows, and can be put together again", async () => {
    const { splitCommand, joinCommand } = await page({});
    expect(splitCommand("  gemini   --acp ")).toEqual(["gemini", "--acp"]);
    expect(splitCommand('"C:\\Program Files\\x\\foo.exe" --dir="a b" ""')).toEqual(["C:\\Program Files\\x\\foo.exe", "--dir=a b", ""]);
    expect(splitCommand("C:\\Users\\O'Brien\\foo.exe it's")).toEqual(["C:\\Users\\O'Brien\\foo.exe", "it's"]);
    expect([splitCommand('foo "a b'), splitCommand("  ")]).toEqual([null, []]);
    for (const words of [["foo"], ["C:\\a b\\c.exe", "", "x\ty", "it's", "--a=b c"]]) expect(splitCommand(joinCommand(words))).toEqual(words);
  });
});

describe("what is said of an AI", () => {
  it("its state, from the answer of the core", async () => {
    const { statusOf } = await page({});
    const is = (more: Partial<AddedAi>, installed = true, checking = false) => statusOf({ ...AI, ...more }, checking, installed);
    expect([is({}), is({ usable: true, check: check({}) }), is({ usable: true }, false), is({ usable: true }, true, true)]).toEqual(["new", "ready", "missing", "checking"]);
    expect([is({ check: check({ result: "reads" }) }), is({ check: check({ noFetch: true }) }), is({ again: "x" }), is({ again: "x", check: check({ result: "unknown", why: "quota" }) })]).toEqual(["ask", "ask", "again", "again"]);
    expect([is({ check: check({ result: "unsafe", unsafe: ["edit"] }) }), is({ check: check({ result: "unknown", why: "differs" }) }), is({ check: check({ result: "unknown", why: "login" }) })]).toEqual(["cannot", "cannot", "unknown"]);
  });

  it("one yes names all there is to know", async () => {
    const { warningsOf } = await page({});
    expect(warningsOf(check({}))).toEqual([]);
    expect(warningsOf(check({ result: "reads" }))).toHaveLength(1);
    expect(warningsOf(check({ noFetch: true }))).toHaveLength(3);
    expect(warningsOf(check({ result: "reads", noFetch: true }))).toHaveLength(4);
  });
});

describe("a check", () => {
  it("tells its steps and tries, and leaves the answer in the list", async () => {
    let end = (_: unknown) => {};
    const t = await page({ "ai.check": () => new Promise((r) => (end = r)) });
    const done = t.startCheck(AI.id);
    expect(t.isChecking(AI, t.checks())).toBe(true);
    for (const [mode, step] of [[undefined, "edit"], ["ask", "edit"], ["ask", "shell"], ["plan", "edit"]] as const) t.onAiEvent({ ai_checking: { id: AI.id, step, ...(mode ? { mode } : {}) } });
    expect(t.checks().running.get(AI.id)).toEqual({ mine: true, step: "edit", modes: ["ask", "plan"] });
    end({ result: { ...AI, usable: true, check: check({}) } });
    await done;
    expect([t.isChecking(AI, t.checks()), t.ais.getAis().added[0]!.usable]).toEqual([false, true]);
  });

  it("that the user stopped is no failure; one that ended by itself says why; one the AI ended leaves it to the list", async () => {
    let refuse = (_: unknown) => {};
    const t = await page({ "ai.check": () => new Promise((r) => (refuse = r)), "ai.check_cancel": () => (refuse({ error: "the check was stopped", code: "stopped" }), { result: { ok: true } }) });
    let done = t.startCheck(AI.id);
    await t.stopCheck(AI.id);
    await done;
    expect([t.checks().failed.get(AI.id), t.checks().running.size, t.checks().stopping.size]).toEqual([{ message: "The check was stopped.", stopped: true }, 0, 0]);
    done = t.startCheck(AI.id);
    expect(t.checks().failed.size).toBe(0);
    refuse({ error: "Nova could not be checked now (quota)", code: "not_checked" });
    await done;
    expect(t.checks().failed.get(AI.id)).toEqual({ message: "Nova could not be checked now (quota)." });
    done = t.startCheck(AI.id);
    refuse({ error: "the check was stopped", code: "stopped" });
    await done;
    expect(t.checks().failed.size).toBe(0);
  });

  it("begun before the page was loaded ends when the list says so, not with its last step", async () => {
    const t = await page({ "ai.check_cancel": () => ({ result: { ok: true } }) }, [{ ...AI, checking: true }]);
    t.onAiEvent({ ai_checking: { id: AI.id, step: "read" } });
    expect(t.isChecking(t.ais.getAis().added[0]!, t.checks())).toBe(true);
    t.ais.setAis({ ais: [CLAUDE], default: "claude", added: [AI] });
    expect(t.isChecking(AI, t.checks())).toBe(false);
    t.ais.setAis({ ais: [CLAUDE], default: "claude", added: [{ ...AI, checking: true }] });
    t.list.now = [AI];
    await t.stopCheck(AI.id);
    expect([t.isChecking(t.ais.getAis().added[0]!, t.checks()), t.checks().stopping.size]).toEqual([false, 0]);
  });

  it("ends with the core", async () => {
    const t = await page({ "ai.check": () => new Promise(() => {}) }, [{ ...AI, checking: true }]);
    void t.startCheck(AI.id);
    t.onAiEvent({ core_state: { running: false } });
    expect(t.isChecking(t.ais.getAis().added[0]!, t.checks())).toBe(false);
  });

  it("a new command takes the place of the old one in the list", async () => {
    const { ais } = await page({}, [AI, { ...AI, id: "acp-b", name: "B" }]);
    ais.putAdded({ ...AI, id: "acp-nova-2", args: [] }, AI.id);
    expect(ais.getAis().added.map((a) => a.id)).toEqual(["acp-nova-2", "acp-b"]);
  });
});
