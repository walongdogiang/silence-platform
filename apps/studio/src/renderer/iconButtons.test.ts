import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

// T-372.2: a button that shows only an icon says what it does: `title` (the tooltip layer makes it the tip and the name),
// or `data-tip` with an `aria-label`. Read from the source, so a new button is caught without a test of its own.

/** May this child put words on the button? Only what surely draws none (an icon, nothing) counts as no. */
function hasWords(c: ts.Node): boolean {
  if (ts.isJsxText(c)) return c.text.trim() !== "";
  if (ts.isJsxExpression(c)) return c.expression ? hasWords(c.expression) : false;
  if (ts.isJsxElement(c) || ts.isJsxFragment(c)) return c.children.some(hasWords);
  if (ts.isJsxSelfClosingElement(c)) return false;
  if (ts.isParenthesizedExpression(c)) return hasWords(c.expression);
  if (ts.isConditionalExpression(c)) return hasWords(c.whenTrue) || hasWords(c.whenFalse);
  if (ts.isBinaryExpression(c) && c.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) return hasWords(c.right);
  return c.kind !== ts.SyntaxKind.NullKeyword;
}

/** `line` of every icon-only `<button>` without a tooltip, and how many icon-only ones there are. */
function scan(name: string, code: string): { iconOnly: number; bare: number[] } {
  const src = ts.createSourceFile(name, code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const out = { iconOnly: 0, bare: [] as number[] };
  const visit = (n: ts.Node) => {
    const open = ts.isJsxElement(n) ? n.openingElement : ts.isJsxSelfClosingElement(n) ? n : null;
    if (open?.tagName.getText() === "button" && !(ts.isJsxElement(n) && n.children.some(hasWords))) {
      const attrs = new Map(open.attributes.properties.map((a) => [a.name?.getText() ?? "...", a.getText()]));
      out.iconOnly++;
      // A switch has its words beside it (`SettingRow`).
      const ok = attrs.has("title") || attrs.has("...") || (attrs.has("data-tip") && attrs.has("aria-label")) || attrs.get("role") === 'role="switch"';
      if (!ok) out.bare.push(src.getLineAndCharacterOfPosition(open.getStart()).line + 1);
    }
    ts.forEachChild(n, visit);
  };
  visit(src);
  return out;
}

const files = (readdirSync(__dirname, { recursive: true }) as string[]).filter((f) => f.endsWith(".tsx") && !f.endsWith(".test.tsx"));

describe("icon-only buttons", () => {
  it("the scan tells a bare icon from a named one", () => {
    expect(scan("a.tsx", `const a = <button aria-label="Close"><X /></button>;`).bare).toEqual([1]);
    expect(scan("a.tsx", `const a = <button>{on ? <A /> : <B />}</button>;`).bare).toEqual([1]);
    expect(scan("a.tsx", `const a = <button title="Close"><X /></button>;`)).toEqual({ iconOnly: 1, bare: [] });
    expect(scan("a.tsx", `const a = <button><X /> {label}</button>;`)).toEqual({ iconOnly: 0, bare: [] });
  });
  it("each has a name and a tooltip", () => {
    const found = files.map((f) => ({ f: relative(__dirname, join(__dirname, f)), ...scan(f, readFileSync(join(__dirname, f), "utf8")) }));
    expect(found.reduce((n, x) => n + x.iconOnly, 0)).toBeGreaterThan(60);
    expect(found.flatMap((x) => x.bare.map((l) => `${x.f}:${l}`))).toEqual([]);
  });
});
