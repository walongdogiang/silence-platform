import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { translator } from "../i18n";
import type { ModelInfo } from "../types";
import { findModels, ModelMenu, stillLoading } from "./ModelMenu";

const m = (id: string, label: string): ModelInfo => ({ id, label, efforts: ["low", "medium", "high"], default_effort: "medium", context_window: 200_000 }) as unknown as ModelInfo;
const claude = [m("opus", "Claude Opus"), m("sonnet", "Claude Sonnet")];
const codex = [m("gpt-a", "GPT A")];
const t = translator("en");

describe("model menu", () => {
  it("the search finds models of every AI, by the AI's name too, the chat's own AI first", () => {
    const lists = [{ cli: "claude", name: "Claude", models: claude }, { cli: "codex", name: "Codex", models: codex }];
    const find = (q: string) => findModels(q, "codex", lists, "gpt-a", t).map((r) => `${r.cli} ${r.name}`);
    expect(find("opus")).toEqual(["claude Opus"]);
    expect(find("claude son")).toEqual(["claude Sonnet"]);
    expect(find("default")).toEqual(["codex Default", "claude Default"]);
    expect(find("nothing")).toEqual([]);
  });

  it("shows the limit as a coloured number, and marks the chosen effort", () => {
    const html = renderToStaticMarkup(
      <ModelMenu cli="claude" onCli={() => {}} models={claude} model="opus" onModel={() => {}} effort="auto" onEffort={() => {}} onClose={() => {}}
        aiLimit={(cli) => (cli === "claude" ? { text: "82% used", short: "82%", tone: "warn" } : { text: "", short: "", tone: "" })} />,
    );
    expect(html).toContain('<small class="usage-warn">82%</small>');
    expect(html.match(/<small class="usage/g)).toHaveLength(1);
    expect(html).toContain("Claude · 82% used");
    expect(html).toMatch(/aria-checked="true" class="active" title="Recommended">Medium/);
  });

  it("says that models are loading, in a search also for the chat's own AI", () => {
    expect(stillLoading(true, true, [])).toBe(true);
    expect(stillLoading(true, false, [undefined, true])).toBe(true);
    expect(stillLoading(false, false, [true])).toBe(false);
    expect(stillLoading(true, false, [false])).toBe(false);
  });

  it("one column without an AI to switch", () => {
    const html = renderToStaticMarkup(<ModelMenu models={claude} model="auto" onModel={() => {}} onClose={() => {}} />);
    expect(html).not.toContain("model-ais");
    expect(html).toContain("Opus");
  });
});
