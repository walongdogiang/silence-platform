import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { LangContext, translator } from "../i18n";
import { Composer, modelTip } from "./Composer";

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

  it("another AI: its default model is named after it and the trigger works (T-132)", () => {
    const out = render({ cli: "codex", onCli: () => {}, model: "auto" });
    expect(out).toMatch(/class="model-trigger-name">Codex · Codex default model/);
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
  it("names the chat's AI for Codex and agy, not Claude Code", () => {
    for (const cli of ["Codex", "agy"]) {
      const tip = modelTip("auto", [], t, cli)!;
      expect(tip.kicker).toBe(cli);
      expect(tip.name).toBe(`${cli} default model`);
      expect(tip.body).toContain(cli);
      expect(tip.body).not.toContain("Claude");
    }
  });
  it("keeps the Claude Code text for Claude chats", () => {
    const tip = modelTip("auto", [], t)!;
    expect(tip.kicker).toBe("Claude");
    expect(tip.body).toContain("Claude Code");
  });
});
