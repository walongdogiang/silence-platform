import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { setAis } from "../../ais";
import { DEFAULT_CHAT_PICK } from "../../chatPick";
import { DEFAULT_PREFS, normalizePrefs } from "../../prefs";
import type { ModelInfo } from "../../types";
import { NewChatPick } from "./ChatSection";

const m = (id: string, label: string, efforts: string[], def = ""): ModelInfo =>
  ({ id, label, tier: "", context_window: 0, tools: true, vision: true, efforts, default_effort: def }) as ModelInfo;

describe("Settings → Default for new chats (T-132)", () => {
  it("starts as Claude · Opus · Medium and survives a reload; bad data falls back", () => {
    expect(DEFAULT_PREFS.newChatPick).toEqual(DEFAULT_CHAT_PICK);
    expect(normalizePrefs({}).newChatPick).toEqual({ cli: "claude", model: "claude-opus@cli", effort: "medium" });
    expect(normalizePrefs({ newChatPick: { cli: "codex", model: "gpt-a", effort: "high" } }).newChatPick).toEqual({ cli: "codex", model: "gpt-a", effort: "high" });
    expect(normalizePrefs({ newChatPick: { cli: "No such AI", model: 1 } }).newChatPick).toEqual({ cli: "claude", model: "auto", effort: "auto" });
  });

  it("lists the chosen AI's models and that model's thinking levels", () => {
    const html = renderToStaticMarkup(
      <NewChatPick value={{ cli: "codex", model: "gpt-a", effort: "high" }} onChange={() => {}} models={[m("gpt-a", "GPT A", ["low", "high"], "high"), m("gpt-b", "GPT B", ["low"])]} />,
    );
    expect(html).toContain('<option value="auto">Default</option>');
    expect(html).toContain(">GPT A</option>");
    expect(html).toContain(">GPT B</option>");
    expect(html).toMatch(/aria-label="Thinking level"[\s\S]*>Low<[\s\S]*>High</);
    expect(html).not.toMatch(/aria-label="Thinking level"[\s\S]*>Max</);
  });

  it("keeps a saved model that is not listed yet selectable", () => {
    const html = renderToStaticMarkup(<NewChatPick value={DEFAULT_CHAT_PICK} onChange={() => {}} models={[]} />);
    expect(html).toContain('value="claude-opus@cli"');
    expect(html).toMatch(/aria-label="Thinking level"[\s\S]*>Medium</);
  });

  it("offers the AIs of the core; a default whose AI is gone shows what a new chat gets instead (T-367.3)", () => {
    setAis({ ais: [{ id: "acp-nova", name: "Nova", installed: true, features: {} }, { id: "codex", name: "Codex", installed: true, features: {} }], default: "codex" });
    const html = renderToStaticMarkup(<NewChatPick value={DEFAULT_CHAT_PICK} onChange={() => {}} models={[]} />);
    expect(html).toMatch(/aria-checked="false">Nova<[\s\S]*aria-checked="true" class="on">Codex</);
    expect(html).not.toContain("Claude");
    expect(html).not.toContain("claude-opus");
  });
});
