import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { CacheState, ModelInfo } from "../types";
import { CacheBar } from "./CacheBar";

const models = [{ id: "claude-opus@cli", label: "Opus" }, { id: "claude-sonnet@cli", label: "Sonnet" }] as ModelInfo[];
const html = (more: Partial<CacheState>, model = "claude-opus@cli", sum = true) =>
  renderToStaticMarkup(<CacheBar chat="c" cli="claude" cache={{ at: Date.now() - 60_000, ttl_ms: 3_600_000, read: 1, total: 208_000, model: "opus", ...more }} model={model} models={models} onModel={() => {}} onSummarize={sum ? () => {} : undefined} />);

describe("CacheBar (T-387)", () => {
  it("another model: how much is read again, and the way back", () => {
    const out = html({}, "claude-sonnet@cli");
    expect(out).toContain("The model changed: Claude will read about 208K tokens again with your next message.");
    expect(out).toContain("Back to Opus");
    expect(out).not.toContain("Summarize");
  });

  it("the way back to the default model; none to a model that is not in the list any more", () => {
    expect(html({ model: "" }, "claude-sonnet@cli")).toContain("Use the default model");
    expect(html({ model: "fable" }, "claude-sonnet@cli")).not.toContain("Back to");
  });

  it("a chat that rested offers Summarize, when there is something older to sum up", () => {
    expect(html({ at: 0 })).toMatch(/has rested[\s\S]*Summarize older messages…/);
    expect(html({ at: 0 }, undefined, false)).not.toContain("Summarize");
  });

  it("another account has no button but Hide; nothing at all when all is well", () => {
    expect(html({ lost: "account" })).toMatch(/The account changed[\s\S]*aria-label="Hide"/);
    expect(html({})).toBe("");
  });
});
