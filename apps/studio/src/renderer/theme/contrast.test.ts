import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ACCENTS, LIGHT_DARKEST_BG, accentTextFor, contrast, luminance, type AccentId } from "./appearance";

// T-221: coloured text in light themes reaches WCAG AA (4.5:1) on every background text sits on.
const css = readFileSync(join(__dirname, "tokens.css"), "utf8");
const BG_KEYS = ["app-bg", "workspace", "sidebar-bg", "surface-1", "surface-2", "surface-3", "input-bg"];

function block(selector: string): string {
  const at = css.indexOf(`${selector} {`);
  expect(at, selector).toBeGreaterThan(-1);
  return css.slice(at, css.indexOf("}", at));
}
function token(body: string, name: string): string | undefined {
  return body.match(new RegExp(`--${name}:\\s*(#[0-9a-f]{6})`, "i"))?.[1];
}

const lightBase = block('[data-theme="light"]');
const lightBlocks = [lightBase, ...[...css.matchAll(/\[data-palette="\w+"\]\[data-theme="light"\] \{[^}]*\}/g)].map((m) => m[0])];
const lightBgs = [...new Set(lightBlocks.flatMap((b) => BG_KEYS.map((k) => token(b, k)).filter((v): v is string => Boolean(v))))];

describe("light theme contrast", () => {
  it("knows every light background, and LIGHT_DARKEST_BG is the darkest one", () => {
    expect(lightBgs.length).toBeGreaterThanOrEqual(20);
    const darkest = [...lightBgs].sort((a, b) => luminance(a) - luminance(b))[0];
    expect(darkest).toBe(LIGHT_DARKEST_BG);
  });

  it.each(["success", "warning", "error", "info", "attention"])("--%s text reaches 4.5:1 on every light background", (name) => {
    const c = token(lightBase, name);
    expect(c, name).toBeDefined();
    for (const bg of lightBgs) expect(contrast(c!, bg), `${c} on ${bg}`).toBeGreaterThanOrEqual(4.5);
  });

  it.each(Object.keys(ACCENTS) as AccentId[])("accent %s text reaches 4.5:1 on every light background", (id) => {
    const text = accentTextFor(ACCENTS[id].accent, "light");
    for (const bg of lightBgs) expect(contrast(text, bg), `${id} ${text} on ${bg}`).toBeGreaterThanOrEqual(4.5);
  });

  it("dark themes keep the accent itself as its text colour", () => {
    expect(accentTextFor("#E5A05B", "dark")).toBe("#e5a05b");
  });

  it("the danger Allow button text reads on the red in both themes", () => {
    const dark = block(":root");
    expect(contrast(token(dark, "on-error")!, token(dark, "error")!)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(token(lightBase, "on-error")!, token(lightBase, "error")!)).toBeGreaterThanOrEqual(4.5);
  });
});

describe("red means risky", () => {
  const styles = readFileSync(join(__dirname, "..", "styles.css"), "utf8");
  it("Allow on a dangerous command is red; Deny keeps the plain button", () => {
    expect(styles).toMatch(/\.perm-level-danger \.perm-btn\.perm-allow \{ background: var\(--error\); color: var\(--on-error\); \}/);
    expect(styles).not.toMatch(/\.perm-deny[^{]*\{[^}]*--error/);
  });
});

describe("waiting colour stands apart", () => {
  const dark = block(":root");
  it.each([
    ["dark", dark],
    ["light", lightBase],
  ])("%s: --attention is not close to any accent or status colour", (_theme, body) => {
    const att = token(body, "attention")!;
    const others = [
      ...Object.values(ACCENTS).map((a) => a.accent),
      ...["success", "warning", "error", "info"].map((n) => token(body, n) ?? token(dark, n)!),
    ];
    for (const o of others) expect(hueDistance(att, o), `${att} vs ${o}`).toBeGreaterThanOrEqual(25);
  });
});

/** Hue angle difference in degrees (0–180). */
function hueDistance(a: string, b: string): number {
  const d = Math.abs(hue(a) - hue(b)) % 360;
  return d > 180 ? 360 - d : d;
}
function hue(hex: string): number {
  const h = hex.replace("#", "");
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255) as [number, number, number];
  const max = Math.max(r, g, b);
  const d = max - Math.min(r, g, b);
  if (d === 0) return 0;
  const raw = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return (raw * 60 + 360) % 360;
}
