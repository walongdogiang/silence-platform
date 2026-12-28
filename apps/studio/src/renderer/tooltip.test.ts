import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { withKeys } from "./appMenu";
import { translator } from "./i18n";
import { parseKeys, parseTip, placeTip } from "./tooltip";

describe("parseKeys", () => {
  it("splits key combos", () => {
    expect(parseKeys("Ctrl+Shift+E")).toEqual(["Ctrl", "Shift", "E"]);
    expect(parseKeys("Ctrl+J")).toEqual(["Ctrl", "J"]);
    expect(parseKeys("Esc")).toEqual(["Esc"]);
    expect(parseKeys("Ctrl+,")).toEqual(["Ctrl", ","]);
  });
  it("rejects plain words and bare letters", () => {
    expect(parseKeys("not wired yet")).toBeNull();
    expect(parseKeys("A")).toBeNull();
    expect(parseKeys("beta")).toBeNull();
    expect(parseKeys("Ctrl+")).toBeNull();
  });
});

describe("parseTip", () => {
  const notes = [translator("en")("common.notWired"), translator("en")("common.notWired")];

  it("pulls a trailing shortcut out of the label", () => {
    expect(parseTip("Toggle Panel (Ctrl+J)", notes)).toEqual({ label: "Toggle Panel", keys: ["Ctrl", "J"] });
    expect(parseTip(withKeys(translator("en")("shell.tools"), "togglePanel"), notes)).toEqual({
      label: "Tools: changes, preview, terminal, files",
      keys: ["Ctrl", "J"],
    });
  });

  it("turns the not-wired suffix into a note", () => {
    expect(parseTip("Voice (not wired yet)", notes)).toEqual({ label: "Voice", note: "not wired yet" });
  });

  it("handles note and shortcut together", () => {
    expect(parseTip("New Terminal (not wired yet) (Ctrl+Shift+`)", notes)).toEqual({
      label: "New Terminal",
      keys: ["Ctrl", "Shift", "`"],
      note: "not wired yet",
    });
  });

  it("leaves other parentheses alone", () => {
    expect(parseTip("Images (max 4)", notes)).toEqual({ label: "Images (max 4)" });
    expect(parseTip("Settings", notes)).toEqual({ label: "Settings" });
    expect(parseTip("(Ctrl+J)", notes)).toEqual({ label: "(Ctrl+J)" });
  });
});

describe("keys in tooltips", () => {
  it("come from the shortcut tables, never typed into a string (T-372.2)", () => {
    const src = readFileSync(join(__dirname, "i18n.ts"), "utf8");
    const strings = [...src.matchAll(/^\s*"([\w.-]+)":\s*"((?:[^"\\]|\\.)*)"/gm)];
    expect(strings.length).toBeGreaterThan(500);
    expect(strings.filter((m) => parseTip(m[2]!).keys).map((m) => m[1])).toEqual([]);
  });
  it("withKeys adds the first combo, or nothing for a command without one", () => {
    expect(withKeys("Hide chats", "toggleAgents")).toBe("Hide chats (Ctrl+B)");
    expect(withKeys("Close", "close")).toBe("Close (Esc)");
    expect(withKeys("Metrics", "toggleMetrics")).toBe("Metrics");
  });
});

describe("placeTip", () => {
  const vp = { width: 1000, height: 800 };
  const tip = { width: 100, height: 24 };

  it("centers above the anchor", () => {
    expect(placeTip({ left: 450, top: 300, width: 100, height: 30 }, tip, vp)).toEqual({ x: 450, y: 270, side: "above" });
  });

  it("goes below when there is no room above (the title bar)", () => {
    expect(placeTip({ left: 450, top: 10, width: 100, height: 30 }, tip, vp)).toEqual({ x: 450, y: 46, side: "below" });
  });

  it("clamps to the viewport edges", () => {
    expect(placeTip({ left: 0, top: 10, width: 20, height: 20 }, tip, vp).x).toBe(8);
    expect(placeTip({ left: 990, top: 10, width: 10, height: 20 }, tip, vp).x).toBe(892);
  });
});
