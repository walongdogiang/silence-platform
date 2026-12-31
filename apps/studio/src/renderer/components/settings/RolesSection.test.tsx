import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { setAis } from "../../ais";
import { DEFAULT_CHAT_PICK } from "../../chatPick";
import { DEFAULT_PREFS, normalizePrefs } from "../../prefs";
import type { ModelInfo } from "../../types";
import { AutoResearch, NewChatPick, pickerId, RolePicker } from "./RolesSection";

const m = (id: string, label: string, efforts: string[], def = ""): ModelInfo =>
  ({ id, label, tier: "", context_window: 0, tools: true, vision: true, efforts, default_effort: def }) as ModelInfo;

describe("Settings → AI roles → Writes the code (T-132)", () => {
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

describe("Settings → AI roles → a role of handed-over work (T-413)", () => {
  const ais = (...ids: string[]) => setAis({ ais: ids.map((id) => ({ id, name: id === "codex" ? "Codex" : "Nova", installed: true, features: id === "codex" ? { model: true as const } : {} })), default: ids[0]! });
  const html = (pick?: Parameters<typeof RolePicker>[0]["pick"], ready = true) => renderToStaticMarkup(<RolePicker role="review" ready={ready} onChange={() => {}} {...(pick ? { pick } : {})} />);

  it("without a pick it is the chat's own AI, and nothing is said about sending code", () => {
    ais("codex", "acp-nova");
    expect(html()).toMatch(/aria-label="Reviews when you ask: AI"[\s\S]*selected="">Same AI as the chat</);
    expect(html()).not.toContain("goes to");
    expect(html()).not.toContain(": Model");
    expect(html(undefined, false)).not.toContain("<select");
  });

  it("a pick names its model and level, also before the AI told what it offers, and says who gets the code", () => {
    ais("codex", "acp-nova");
    const h = html({ cli: "codex", model: "gpt-x", effort: "high" });
    expect(h).toMatch(/: Model"[\s\S]*selected="">gpt-x</);
    expect(h).toMatch(/: Thinking level"[\s\S]*selected="">High</);
    expect(h).toContain("goes to Codex");
    expect(html({ cli: "acp-nova" })).not.toContain(": Model");
  });

  it("the switch for research names the AI that gets the code and is off until it is turned on (T-414)", () => {
    ais("codex", "acp-nova");
    const h = (auto?: boolean) => renderToStaticMarkup(<AutoResearch pick={{ cli: "codex", ...(auto === undefined ? {} : { auto }) }} onChange={() => {}} />);
    expect(h()).toContain("hands that reading to Codex");
    expect([h(), h(false), h(true)].map((x) => /aria-checked="(\w+)"/.exec(x)![1])).toEqual(["false", "false", "true"]);
  });

  it("finds the row of a model the core keeps by another name", () => {
    const list = [{ id: "claude-opus@cli" }, { id: "sonnet[1m]" }];
    expect(["opus", "claude-opus@cli", "sonnet[1m]", "gone"].map((m) => pickerId(m, list))).toEqual(["claude-opus@cli", "claude-opus@cli", "sonnet[1m]", "gone"]);
    expect(pickerId("gpt-x", [])).toBe("gpt-x");
  });

  it("an AI that is gone stays shown, with what that means", () => {
    ais("acp-nova");
    const h = html({ cli: "codex", model: "gpt-x" });
    expect(h).toContain('role="alert"');
    expect(h).toContain("pick another AI");
    expect(h).not.toContain("goes to");
  });
});
