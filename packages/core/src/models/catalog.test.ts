import { describe, expect, it } from "vitest";
import { claudeCatalog, FALLBACK_MODELS, studioId } from "../backends/claude/models.js";
import { catalog } from "./catalog.js";

describe("models catalog (T-034)", () => {
  it("keeps the picker's saved ids for Claude aliases and passes others through", () => {
    expect(studioId("opus")).toBe("claude-opus@cli");
    expect(studioId("default")).toBe("default");
    expect(studioId("sonnet[1m]")).toBe("sonnet[1m]");
    expect(studioId("claude-opus-5-5")).toBe("claude-opus-5-5");
  });

  it("maps a backend list to the Studio's ModelInfo shape", () => {
    const m = claudeCatalog([{ id: "sonnet[1m]", label: "Sonnet (1M context)" }])[0]!;
    expect(m).toMatchObject({ id: "sonnet[1m]", label: "Sonnet (1M context)", tier: "mid", provider_kind: "claude_cli", available: true });
    expect(m.efforts).toContain("max");
    expect(claudeCatalog([{ id: "default", label: "Default" }])).toEqual([]);
  });

  it("fallback lists Claude's aliases", () => {
    const list = claudeCatalog(FALLBACK_MODELS);
    expect(list.map((m) => m.id)).toEqual(["claude-opus@cli", "claude-sonnet@cli", "claude-haiku@cli", "claude-fable@cli"]);
  });

  it("Codex / agy models keep their own id, efforts and default (T-132)", () => {
    const [a, b] = catalog([{ id: "gpt-a", label: "GPT A", efforts: ["low", "high"], defaultEffort: "high", isDefault: true }, { id: "gpt-b", label: "" }], "codex", "Codex");
    expect(a).toMatchObject({ id: "gpt-a", label: "GPT A", efforts: ["low", "high"], default_effort: "high", provider: "codex", provider_label: "Codex", provider_kind: "cli", is_default: true });
    expect(b).toMatchObject({ id: "gpt-b", label: "gpt-b", efforts: [], default_effort: "" });
    expect(b).not.toHaveProperty("is_default");
  });
});
