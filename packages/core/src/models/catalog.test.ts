import { describe, expect, it } from "vitest";
import { catalog, FALLBACK_MODELS, studioId } from "./catalog.js";

describe("models catalog (T-034)", () => {
  it("keeps the picker's saved ids for Claude aliases and passes others through", () => {
    expect(studioId("opus")).toBe("claude-opus@cli");
    expect(studioId("default")).toBe("default");
    expect(studioId("sonnet[1m]")).toBe("sonnet[1m]");
    expect(studioId("claude-opus-5-5")).toBe("claude-opus-5-5");
  });

  it("maps a backend list to the Studio's ModelInfo shape", () => {
    const m = catalog([{ id: "sonnet[1m]", label: "Sonnet (1M context)" }])[0]!;
    expect(m).toMatchObject({ id: "sonnet[1m]", label: "Sonnet (1M context)", tier: "mid", provider_kind: "claude_cli", available: true });
    expect(m.efforts).toContain("max");
    expect(catalog([{ id: "default", label: "Default" }])).toEqual([]);
  });

  it("fallback lists Claude's aliases", () => {
    const list = catalog(FALLBACK_MODELS);
    expect(list.map((m) => m.id)).toEqual(["claude-opus@cli", "claude-sonnet@cli", "claude-haiku@cli", "claude-fable@cli"]);
  });
});
