import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { diffRows, hunksOf } from "../diffSummary";
import { hiddenIn } from "../hiddenChars";
import { DiffTable, TokenLine } from "./CodeView";

const html = (el: JSX.Element) => renderToStaticMarkup(el);

describe("TokenLine", () => {
  it("cuts tokens at mark edges; where marks overlap the piece has both classes", () => {
    const tokens = [{ text: "let ", cls: "tk-keyword" }, { text: "abcd", cls: "" }];
    expect(html(<TokenLine text="let abcd" tokens={tokens} marks={[{ start: 4, end: 7, className: "chg" }, { start: 6, end: 8, className: "find-hit" }]} />)).toBe(
      '<span class="tk-keyword">let </span><mark class="chg">ab</mark><mark class="chg find-hit">c</mark><mark class="find-hit">d</mark>',
    );
  });

  it("never shows the tokens of another text", () => {
    expect(html(<TokenLine text="rm -rf build" tokens={[{ text: "echo ok", cls: "tk-string" }]} />)).toBe("rm -rf build");
  });

  it("boxes characters that hide or reorder text, and leaves emoji and Vietnamese alone", () => {
    const out = html(<TokenLine text={"if (a\u202E) \u200Bok"} />);
    expect(out).toContain('<span class="hidden-char" data-code="U+202E">');
    expect(out).toContain('data-code="U+200B"');
    // A blank letter as a name, a return that hides the start of a command, a selector carrying data.
    expect(html(<TokenLine text={"const { a,\u3164 } = q;"} />)).toContain('data-code="U+3164"');
    expect(html(<TokenLine text={"rm -rf x\recho ok"} />)).toContain('data-code="U+000D"');
    expect(html(<TokenLine text={"a\u{e0101}b"} />)).toContain('data-code="U+E0101"');
    expect(html(<TokenLine text={"line\r"} />)).not.toContain("hidden-char");
    expect(hiddenIn("a\u202Eb\u200Bc")).toBe(2);
    expect(html(<TokenLine text={"tiếng Việt 👨‍👩‍👧 \t tab"} />)).not.toContain("hidden-char");
  });
});

describe("DiffTable", () => {
  it("shows the skipped lines, line numbers and the changed part", () => {
    const text = Array.from({ length: 20 }, (_, i) => `l${i + 1}${i === 9 ? " is old" : ""}`).join("\n");
    const rows = diffRows(text, text.replace("old", "new"));
    const out = html(<DiffTable hunks={hunksOf(rows)} rows={rows} lang="plaintext" />);
    expect(out).toContain("⋯ 6 unchanged lines");
    expect(out).toContain('<td class="ln">10</td><td class="code">l10 is <mark class="chg">old</mark>');
    expect(out).toContain('l10 is <mark class="chg">new</mark>');
    expect(out).not.toContain("<td class=\"ln\">14</td>");
  });
});
