import { describe, expect, it } from "vitest";
import { contextLevel, contextPct, contextTip, fmtTok, leftBeforeSummary, rowLabel, rowPct, windowRows } from "./contextUsage";
import type { ContextRow, ContextUsage } from "./types";
import { translator } from "./i18n";

const en = translator("en");
const usage = (used: number, window: number, rows: ContextRow[] = []): ContextUsage => ({ cli: "claude", current: true, turn: 1, used, window, model: "opus", measured: true, rows });
const none: ContextUsage = { ...usage(0, 0), measured: false };

describe("context usage", () => {
  it("uses the window the AI reports", () => {
    expect(contextPct(usage(10_000, 1_000_000))).toBe(1);
    expect(contextPct(usage(128_000, 256_000))).toBe(50);
    expect(contextPct(undefined)).toBe(0);
    expect(contextPct(none)).toBe(0);
  });

  it("levels count what the AI keeps for its summary as taken", () => {
    const kept: ContextRow[] = [{ id: "autocompact_buffer", kind: "buffer", tokens: 20 }];
    expect(contextLevel(usage(69, 100))).toBe("ok");
    expect(contextLevel(usage(70, 100))).toBe("warn");
    expect(contextLevel(usage(90, 100))).toBe("full");
    expect(contextLevel(usage(60, 100, kept))).toBe("warn");
    expect(contextLevel(usage(72, 100, kept))).toBe("full");
    expect(contextLevel(none)).toBe("ok");
  });

  it("the tip names the AI, and does not call a missing number 0%", () => {
    expect(contextTip(usage(6_200, 1_000_000), "Claude", en)).toBe("Claude context · 6.2K / 1M (1%)");
    expect(contextTip(none, "Codex", en)).toBe("Codex context · no number yet");
    expect(contextTip(undefined, "agy", en)).toBe("agy context · no number yet");
  });

  it("formats tokens and shares", () => {
    expect(fmtTok(1_000_000)).toBe("1M");
    expect(fmtTok(6_200)).toBe("6.2K");
    expect(rowPct(175_900, 400_000)).toBe("44.0%");
    expect(rowPct(1, 400_000)).toBe("<0.1%");
  });

  it("rows: largest first, then kept and free; deferred and empty ones are left out", () => {
    const u = usage(30, 100, [
      { id: "free_space", kind: "free", tokens: 50 },
      { id: "skills", kind: "used", tokens: 10 },
      { id: "messages", kind: "used", tokens: 20 },
      { id: "custom_agents", kind: "used", tokens: 0 },
      { id: "mcp_tools_deferred", kind: "deferred", tokens: 9 },
      { id: "autocompact_buffer", kind: "buffer", tokens: 20 },
    ]);
    expect(windowRows(u).map((r) => r.id)).toEqual(["messages", "skills", "autocompact_buffer", "free_space"]);
    expect(leftBeforeSummary(u)).toBe(50);
    expect(leftBeforeSummary(usage(30, 100, [{ id: "free_space", kind: "free", tokens: 70 }]))).toBeUndefined();
  });

  it("a row a newer CLI adds keeps its own name", () => {
    expect(rowLabel("memory_files", en)).toBe("Memory files");
    expect(rowLabel("output_style", en)).toBe("output style");
  });
});
