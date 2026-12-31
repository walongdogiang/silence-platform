import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { LangContext, translator } from "../i18n";
import type { CliId, ModelInfo } from "../types";
import { setAis } from "../ais";
import { GoneAiBar } from "./GoneAiBar";
import { Composer } from "./Composer";
import { modelTip } from "./ModelMenu";

const base = {
  prompt: "",
  onPrompt: () => {},
  onSend: () => {},
  onChip: () => {},
  mode: "agent" as const,
  model: "auto",
  models: [],
  onModel: () => {},
  disabled: false,
};

// Asserts Vietnamese labels, so it renders in "vi" explicitly (the default is English).
const html = (over: { busy: boolean; prompt?: string; onStop?: () => void }) =>
  renderToStaticMarkup(
    <LangContext.Provider value="en">
      <Composer {...base} {...over} />
    </LangContext.Provider>,
  );

describe("Composer Stop", () => {
  it("đang chạy + có onStop: hiện nút Dừng, không hiện nút gửi", () => {
    const out = html({ busy: true, onStop: () => {} });
    expect(out).toContain('aria-label="Stop"');
    expect(out).not.toContain('title="Enter"');
  });

  it("đang chạy dù đã gõ chữ: vẫn là nút Dừng", () => {
    const out = html({ busy: true, prompt: "tiếp", onStop: () => {} });
    expect(out).toContain('aria-label="Stop"');
    expect(out).not.toContain('title="Enter"');
  });

  it("không chạy: không có nút Dừng", () => {
    const out = html({ busy: false, prompt: "xin chào", onStop: () => {} });
    expect(out).not.toContain('aria-label="Stop"');
    expect(out).toContain('title="Enter"');
  });
});

describe("Composer images and the model (T-332)", () => {
  const m = (id: string, vision: boolean, is_default = false) => ({ id, label: id.toUpperCase(), tier: "", context_window: 0, tools: true, vision, is_default }) as unknown as ModelInfo;
  const render = (cli: CliId, models: ModelInfo[], model = "auto", images = ["data:image/png;base64,QUJD"]) =>
    renderToStaticMarkup(
      <LangContext.Provider value="en">
        <Composer {...base} busy={false} prompt="x" cli={cli} onCli={() => {}} models={models} model={model} images={images} onImages={() => {}} />
      </LangContext.Provider>,
    );
  const blocked = (out: string) => out.includes("cannot read images") && /<button[^>]*class="[^"]*send[^"]*"[^>]*disabled/.test(out);

  for (const cli of ["codex", "agy"] as const) {
    it(`${cli}: a model that cannot read images is said and cannot be sent to; also the default one`, () => {
      const models = [m("good", true, true), m("blind", false)];
      const picked = render(cli, models, "blind");
      expect(blocked(picked)).toBe(true);
      expect(picked).toContain("BLIND cannot read images. Remove them or pick another model.");
      expect(picked).toContain("Use the default model");
      expect(blocked(render(cli, models, "good"))).toBe(false);
      expect(blocked(render(cli, models))).toBe(false);
      expect(blocked(render(cli, models, "blind", []))).toBe(false);
      const byDefault = render(cli, [m("blind", false, true)]);
      expect(blocked(byDefault)).toBe(true);
      expect(byDefault).not.toContain("Use the default model");
    });
  }

  it("Claude's default reads images", () => expect(blocked(render("claude", [m("blind", false)]))).toBe(false));
});

describe("Composer AI picker (T-103.5, T-139)", () => {
  const render = (over: Record<string, unknown>) =>
    renderToStaticMarkup(
      <LangContext.Provider value="en">
        <Composer {...base} busy={false} {...over} />
      </LangContext.Provider>,
    );

  it("one trigger names the chat's AI and its model", () => {
    const out = render({ cli: "claude", onCli: () => {} });
    expect(out).toContain('aria-label="AI, model and effort"');
    expect(out).toMatch(/class="model-trigger-name">Claude · /);
    expect(out).not.toContain("cli-trigger");
  });

  it("another AI: the trigger names it, and works (T-132)", () => {
    const out = render({ cli: "codex", onCli: () => {}, model: "auto" });
    expect(out).toMatch(/class="model-trigger-name">Codex · Default/);
    expect(out).not.toMatch(/class="model-trigger"[^>]*disabled=""/);
  });

  it("no AI name without a chat to switch (onCli missing)", () => {
    expect(render({ cli: "claude" })).not.toMatch(/model-trigger-name">Claude · /);
  });
});

describe("Composer layout (T-139)", () => {
  const out = html({ busy: false });

  it("settings sit in a row under the input box; attach and send stay inside", () => {
    const formEnd = out.indexOf("</form>");
    const bar = out.indexOf('class="composer-bar"');
    expect(bar).toBeGreaterThan(formEnd);
    expect(out.indexOf("mode-trigger")).toBeGreaterThan(bar);
    expect(out.indexOf('class="model-trigger"')).toBeGreaterThan(bar);
    expect(out.indexOf('aria-label="Show context usage"')).toBeGreaterThan(bar);
    expect(out.indexOf('title="Enter"')).toBeLessThan(formEnd);
  });

  it("empty box: send shows (disabled), no voice buttons", () => {
    expect(out).toMatch(/<button class="send" disabled=""/);
    expect(out).not.toContain("not wired yet");
  });
});
describe("Composer default-model hover card", () => {
  const t = translator("en");
  it("names the chat's AI", () => {
    for (const cli of ["Codex", "Nova"]) {
      const tip = modelTip("auto", [], t, cli)!;
      expect(tip.kicker).toBe(cli);
      expect(tip.name).toBe("Default");
      expect(tip.body).toContain(cli);
      expect(tip.body).not.toContain("Claude");
    }
  });
});

describe("Composer and the AIs of the core (T-367.3)", () => {
  const ai = (id: string, name: string, features = {}) => ({ id, name, installed: true, features });
  const PNG = "data:image/png;base64,QUJD";
  const render = (cli: string, over: Record<string, unknown> = {}) =>
    renderToStaticMarkup(
      <LangContext.Provider value="en">
        <Composer {...base} busy={false} prompt="x" cli={cli} onCli={() => {}} onImages={() => {}} {...over} />
      </LangContext.Provider>,
    );
  const canSend = (out: string) => !/<button class="send"[^>]*disabled/.test(out);

  it("says that the AI takes no pictures, and does not offer to add or send them", () => {
    setAis({ ais: [ai("claude", "Claude", { images: true, model: true }), ai("acp-nova", "Nova")], default: "claude" });
    const none = render("acp-nova");
    expect([canSend(none), canSend(render("claude", { images: [PNG] }))]).toEqual([true, true]);
    expect(none).toMatch(/title="Nova takes no pictures\."[^>]*disabled=""/);
    const has = render("acp-nova", { images: [PNG] });
    expect(canSend(has)).toBe(false);
    expect(has).toContain("Nova takes no pictures. Remove them or pick another AI.");
  });

  it("an AI that is gone keeps its name and gets no message; a note on a card still goes out", () => {
    expect(render("codex")).toMatch(/model-trigger-name">Codex · /);
    expect(canSend(render("codex"))).toBe(false);
    expect(canSend(render("codex", { note: { onCancel: () => {} } }))).toBe(true);
    const barOf = (cli: string) => renderToStaticMarkup(<GoneAiBar cli={cli} onSwitch={() => {}} onSettings={() => {}} onFocusLost={() => {}} />);
    const bar = barOf("codex");
    expect(bar).toContain("Codex is no longer in 5ilence. Pick another AI to go on with this chat.");
    expect(bar.match(/Switch to \w+/g)).toEqual(["Switch to Claude", "Switch to Nova"]);
    expect(bar).not.toContain("Open in Settings");
    // Added, and only waiting for a check (T-367.8): not gone, and it says why.
    const mira = { id: "acp-mira", name: "Mira", command: "mira", args: [], usable: false };
    const withMira = (more: object) => (setAis({ ais: [ai("claude", "Claude")], default: "claude", added: [{ ...mira, ...more }] }), barOf("acp-mira"));
    const again = withMira({ again: "Mira is version 10 now, and was checked as 9.9." });
    expect(again).toContain("Mira is version 10 now, and was checked as 9.9.");
    expect(again).not.toContain("no longer in 5ilence");
    expect(again.indexOf("Open in Settings")).toBeLessThan(again.indexOf("Switch to Claude"));
    expect(withMira({})).toContain("Mira has to be checked before it can be used.");
    expect(withMira({ checking: true })).toContain("Mira is being checked.");
  });
});
