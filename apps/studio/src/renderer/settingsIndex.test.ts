import { describe, expect, it } from "vitest";
import { MSG_KEYS, translator } from "./i18n";
import { SETTINGS_INDEX, fold, isSettingsSection, searchSettings } from "./settingsIndex";

const en = translator("en");

describe("settings search", () => {
  it("folds case and Vietnamese diacritics", () => {
    expect(fold("Màu Nhấn Đậm")).toBe("mau nhan dam");
  });

  it("finds settings by label, any case", () => {
    expect(searchSettings("accent", en).map((e) => e.id)).toContain("accent");
    expect(searchSettings("ACCENT", en).map((e) => e.id)).toContain("accent");
  });

  it("matches keywords and needs every word", () => {
    expect(searchSettings("wallpaper", en).map((e) => e.id)).toContain("background");
    expect(searchSettings("api key", en)).toEqual([]);
    expect(searchSettings("theme zzz", en)).toEqual([]);
  });

  it("finds the new chat, code and notification rows", () => {
    expect(searchSettings("font size", en).map((e) => e.id)).toContain("code-size");
    expect(searchSettings("notification finished", en).map((e) => e.id)).toContain("notif-done");
    expect(searchSettings("verbose", en).map((e) => e.id)).toEqual(["chat-view"]);
  });

  it("returns nothing for an empty query", () => {
    expect(searchSettings("   ", en)).toEqual([]);
  });

  it("only points at real strings and sections", () => {
    const keys = new Set<string>(MSG_KEYS);
    for (const e of SETTINGS_INDEX) {
      expect(keys.has(e.label), e.label).toBe(true);
      if (e.desc) expect(keys.has(e.desc), e.desc).toBe(true);
      expect(isSettingsSection(e.section)).toBe(true);
    }
    expect(new Set(SETTINGS_INDEX.map((e) => e.id)).size).toBe(SETTINGS_INDEX.length);
  });
});
