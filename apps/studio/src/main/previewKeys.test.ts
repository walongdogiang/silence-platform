import { describe, expect, it } from "vitest";
import { forwardedShortcut, type KeyInput } from "./previewKeys";

const key = (code: string, mods: Partial<KeyInput> = {}): KeyInput => ({
  type: "keyDown",
  control: false,
  shift: false,
  alt: false,
  meta: false,
  code,
  ...mods,
});

describe("forwardedShortcut", () => {
  it("forwards the menu keys Ctrl+N, Ctrl+, and F8, keeps Ctrl+W / Ctrl+Tab / Ctrl+O on the page (T-217)", () => {
    expect(forwardedShortcut(key("KeyN", { control: true }))).toBe(true);
    expect(forwardedShortcut(key("Comma", { control: true }))).toBe(true);
    expect(forwardedShortcut(key("F8"))).toBe(true);
    expect(forwardedShortcut(key("KeyW", { control: true }))).toBe(false);
    expect(forwardedShortcut(key("Tab", { control: true }))).toBe(false);
    expect(forwardedShortcut(key("KeyO", { control: true }))).toBe(false);
  });
  it("chuyển Ctrl+J, Ctrl+B, Ctrl+Shift+B, Ctrl+Shift+F, Ctrl+Alt+U về app", () => {
    expect(forwardedShortcut(key("KeyF", { control: true, shift: true }))).toBe(true);
    expect(forwardedShortcut(key("KeyF", { control: true }))).toBe(false); // the page's own search
    expect(forwardedShortcut(key("KeyB", { control: true }))).toBe(true);
    expect(forwardedShortcut(key("KeyJ", { control: true }))).toBe(true);
    expect(forwardedShortcut(key("KeyB", { control: true, shift: true }))).toBe(true);
    expect(forwardedShortcut(key("KeyU", { control: true, alt: true }))).toBe(true);
  });

  it("để trang tự xử lý phím khác và keyUp", () => {
    expect(forwardedShortcut(key("KeyJ"))).toBe(false);
    expect(forwardedShortcut(key("KeyB", { control: true, alt: true }))).toBe(false);
    expect(forwardedShortcut(key("KeyC", { control: true }))).toBe(false);
    expect(forwardedShortcut(key("KeyJ", { control: true, type: "keyUp" }))).toBe(false);
  });
});
