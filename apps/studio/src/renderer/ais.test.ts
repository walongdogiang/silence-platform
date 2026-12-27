// The list of AIs in Studio and on the phone (T-367.3).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const ai = (id: string, name: string, features = {}) => ({ id, name, installed: true, features });
const CLAUDE = ai("claude", "Claude", { images: true, model: true });
const store = new Map<string, string>();

/** The module as it is after the app was started again. */
async function start() {
  vi.resetModules();
  return import("./ais");
}

beforeEach(() => {
  store.clear();
  vi.stubGlobal("localStorage", { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) });
});
afterEach(() => vi.unstubAllGlobals());

describe("the list of AIs", () => {
  it("until the core answers: the three AIs there always were, and none counts as gone", async () => {
    const m = await start();
    expect(m.getAis().ais.map((a) => a.name)).toEqual(["Claude", "Codex", "Antigravity"]);
    expect([m.isGone("acp-nova"), m.aiCan("acp-nova", "images"), m.whyNotSend("acp-nova", 1)]).toEqual([false, true, null]);
  });

  it("then it is the core's, and nonsense does not replace it", async () => {
    const m = await start();
    m.setAis({ ais: [CLAUDE, ai("acp-nova", "Nova")], default: "acp-nova" });
    for (const bad of [null, {}, { ais: [] , default: "x" }, { ais: "x" }]) m.setAis(bad);
    expect(m.getAis()).toMatchObject({ known: true, default: "acp-nova", ais: [{ id: "claude" }, { id: "acp-nova" }] });
    expect([m.aiName("acp-nova"), m.aiName("codex"), m.aiName("other"), m.aiName(undefined)]).toEqual(["Nova", "Codex", "other", ""]);
    expect([m.isGone("codex"), m.isGone("acp-nova"), m.isGone("constructor")]).toEqual([true, false, true]);
  });

  it("an AI that is gone keeps its name after a restart", async () => {
    (await start()).setAis({ ais: [CLAUDE, ai("acp-nova", "Nova")], default: "claude" });
    const m = await start();
    m.setAis({ ais: [CLAUDE], default: "claude" });
    expect([m.aiName("acp-nova"), m.isGone("acp-nova")]).toEqual(["Nova", true]);
    store.set("silence.ai.names", "[broken");
    expect((await start()).aiName("claude")).toBe("Claude");
  });

  it("the core names an AI that cannot be picked, also one never seen here (T-367.6)", async () => {
    const m = await start();
    const list = { ais: [CLAUDE], default: "claude" };
    m.setAis(list);
    const seen = m.getAis();
    m.setAis({ ...list, unavailable: [{ id: "acp-nova", name: "Nova" }] });
    expect([m.aiName("acp-nova"), m.isGone("acp-nova"), m.getAis() === seen]).toEqual(["Nova", true, false]);
    expect((await start()).aiName("acp-nova")).toBe("Nova");
  });

  it("says why a message cannot go out", async () => {
    const m = await start();
    m.setAis({ ais: [CLAUDE, ai("acp-nova", "Nova")], default: "claude" });
    expect([m.whyNotSend("claude", 2), m.whyNotSend("acp-nova", 0), m.whyNotSend("acp-nova", 1), m.whyNotSend("codex", 1)]).toEqual([null, null, "images", "gone"]);
  });

  it("an id read from disk may be of any AI, but looks like one", async () => {
    const m = await start();
    expect(["claude", "acp-nova-2", "Claude", "", "a b", "../x", 3, null].map(m.isAiId)).toEqual([true, true, false, false, false, false, false, false]);
  });
});
