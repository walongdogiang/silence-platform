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

/** Every palette in both themes, with the tokens it takes from its base. */
const themes = ["dark", "light"].flatMap((theme) => {
  const base = theme === "dark" ? block(":root") : lightBase;
  const own = [...css.matchAll(new RegExp(`\\[data-palette="(\\w+)"\\]\\[data-theme="${theme}"\\] \\{([^}]*)\\}`, "g"))];
  const names = ["espresso", ...own.map((m) => m[1]!).filter((n) => n !== "espresso")];
  return names.map((name) => {
    const body = own.find((m) => m[1] === name)?.[2] ?? "";
    return { name: `${theme} ${name}`, get: (k: string) => (token(body, k) ?? token(base, k) ?? token(block(":root"), k))! };
  });
});

// T-372.2: the neutral look. Words have to read on a row under the pointer and on the open one too.
describe("every palette, dark and light", () => {
  it("covers the five palettes in both themes", () => {
    expect(themes.map((t) => t.name).sort()).toEqual(["dark", "light"].flatMap((x) => ["espresso", "forest", "graphite", "ocean", "plum"].map((p) => `${x} ${p}`)));
  });
  it.each(themes)("$name: words reach 4.5:1 on every background, under the pointer and selected", ({ get }) => {
    for (const bg of [...BG_KEYS, "surface-hover", "surface-active"])
      for (const text of ["text-primary", "text-secondary", "text-muted"]) expect(contrast(get(text), get(bg)), `${text} on ${bg}`).toBeGreaterThanOrEqual(4.5);
    for (const bg of [...BG_KEYS, "surface-active"]) expect(contrast(get("error"), get(bg)), `error on ${bg}`).toBeGreaterThanOrEqual(4.5);
    for (const bg of ["workspace", "surface-1", "surface-2"]) expect(contrast(get("syn-comment"), get(bg)), `syn-comment on ${bg}`).toBeGreaterThanOrEqual(4.5);
  });
  it.each(themes)("$name: dots and PR icons reach 3:1, also on a row under the pointer", ({ get }) => {
    for (const bg of [...BG_KEYS, "surface-hover", "surface-active"])
      for (const dot of ["attention", "error", "state-done", "state-run", "pr-merged", "success"]) expect(contrast(get(dot), get(bg)), `${dot} on ${bg}`).toBeGreaterThanOrEqual(3);
  });
  it.each(themes)("$name: the numbers of the model menu read, and its tick shows, on every row", ({ get }) => {
    for (const bg of ["surface-1", "surface-2", "surface-active"]) {
      for (const c of ["usage-ok", "usage-warn", "usage-high"]) expect(contrast(get(c), get(bg)), `${c} on ${bg}`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(get("check"), get(bg)), `check on ${bg}`).toBeGreaterThanOrEqual(3);
    }
  });
  it.each(themes)("$name: a main button reads, and is grey", ({ get }) => {
    for (const bg of ["btn", "btn-hover"]) {
      expect(contrast(get("on-btn"), get(bg))).toBeGreaterThanOrEqual(7);
      expect(get(bg)).toMatch(/^#(..)\1\1$/);
    }
  });
});

describe("light theme contrast", () => {
  it("knows every light background, and LIGHT_DARKEST_BG is the darkest one", () => {
    expect(lightBgs.length).toBeGreaterThanOrEqual(20);
    const darkest = [...lightBgs].sort((a, b) => luminance(a) - luminance(b))[0];
    expect(darkest).toBe(LIGHT_DARKEST_BG);
  });

  it.each(["success", "warning", "error", "info"])("--%s text reaches 4.5:1 on every light background", (name) => {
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
  it("buttons never take the accent (T-372.2)", () => {
    for (const cls of [".btn-solid", ".btn-strong", ".run-btn", ".primary", ".send", ".mode-trigger", ".perm-btn.perm-allow"]) {
      const rules = [...styles.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter((m) => m[1]!.split(",").some((s) => s.trim().startsWith(cls) && !s.includes(":focus-visible")));
      expect(rules.length, cls).toBeGreaterThan(0);
      for (const r of rules) expect(r[2], r[1]!.trim()).not.toMatch(/--(on-)?accent/);
    }
  });
  it("main buttons are near white in dark, near black in light, second ones grey, all of them flat", () => {
    const dark = block(":root");
    expect(token(dark, "btn")).toBe("#efefef");
    for (const body of [dark, lightBase]) {
      for (const bg of ["btn", "btn-hover"]) expect(contrast(token(body, "on-btn")!, token(body, bg)!)).toBeGreaterThanOrEqual(4.5);
      for (const bg of ["btn-2", "btn-2-hover"]) expect(contrast(token(body, "text-primary")!, token(body, bg)!)).toBeGreaterThanOrEqual(4.5);
      // The word of a destroying second button (Discard, Delete).
      expect(contrast(token(body, "error")!, token(body, "btn-2")!)).toBeGreaterThanOrEqual(4.5);
    }
    for (const cls of [".btn-solid", ".btn-strong", ".run-btn", ".primary", ".send", ".perm-btn", ".btn-light", ".ghost", ".ie-primary"]) {
      const rules = [...styles.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter((m) => m[1]!.split(",").some((s) => s.trim().replace(/^.*\*\/\s*/s, "").startsWith(cls)));
      expect(rules.length, cls).toBeGreaterThan(0);
      for (const r of rules) expect(r[2], r[1]!.trim()).not.toMatch(/box-shadow/);
    }
  });
  it("the sky button's letters stand off their edge, the darkest part of them too", () => {
    const sky = /\.sky-btn \{([^}]*)\}/.exec(styles)![1]!;
    expect(contrast(token(sky, "sky-foot")!, token(sky, "sky-edge")!)).toBeGreaterThanOrEqual(4.5);
  });
  it("Allow on a dangerous command is red; Deny keeps the plain button", () => {
    expect(styles).toMatch(/\.perm-level-danger \.perm-btn\.perm-allow \{ background: var\(--error\); color: var\(--on-error\); \}/);
    expect(styles).not.toMatch(/\.perm-deny[^{]*\{[^}]*--error/);
  });
});

// T-329: the yellow of the phone app. It is close to --warning and to the copper accent, so the shape (WaitMark: a filled
// circle with `!`, a filled bubble with `?`) and the words tell them apart; it only fills that shape.
describe("waiting for you: the phone's hue, in a shape of its own", () => {
  const dark = block(":root");
  const phone = readFileSync(join(__dirname, "..", "..", "remote", "styles.css"), "utf8");
  const [phoneDark, phoneLight] = [...phone.matchAll(/--wait:\s*(#[0-9a-f]{6})/gi)].map((m) => m[1]!);
  const styles = readFileSync(join(__dirname, "..", "styles.css"), "utf8");

  it("has the phone's hue in both themes", () => {
    expect(hueDistance(token(dark, "attention")!, phoneDark!)).toBeLessThanOrEqual(3);
    expect(hueDistance(token(lightBase, "attention")!, phoneLight!)).toBeLessThanOrEqual(3);
  });
  it("the shape reaches 3:1 on every light background, its sign 4:1 on the shape", () => {
    for (const bg of lightBgs) expect(contrast(token(lightBase, "attention")!, bg), bg).toBeGreaterThanOrEqual(3);
    for (const body of [dark, lightBase]) expect(contrast(token(body, "on-attention")!, token(body, "attention")!)).toBeGreaterThanOrEqual(4);
  });
  it("is never a text colour", () => {
    expect(styles).toContain("fill: var(--attention)");
    expect(styles).not.toMatch(/(^|[;{\s])color:\s*var\(--attention\)/);
  });

  it.each([
    ["dark", dark],
    ["light", lightBase],
  ])("%s: --attention is not close to any other accent or status colour", (_theme, body) => {
    const att = token(body, "attention")!;
    const others = [
      ...Object.entries(ACCENTS).filter(([id]) => id !== "copper").map(([, a]) => a.accent),
      ...["success", "error", "info"].map((n) => token(body, n) ?? token(dark, n)!),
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
