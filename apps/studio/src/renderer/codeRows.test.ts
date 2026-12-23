import { describe, expect, it } from "vitest";
import { blocksOf, findInRows, lineOfRow, newLineAt, place, rowOfLine, rowOfNewLine, rowTokens, sidesOf, textBetween } from "./codeRows";
import { diffRows, foldRows } from "./diffSummary";
import { tokenizeLines } from "./syntax";

/** `[class] text` of every coloured piece of a row. */
const colours = async (before: string, after: string, lang = "typescript") => {
  const rows = diffRows(before, after);
  const sides = sidesOf(rows);
  const tokens = rowTokens(sides.at, await Promise.all(sides.texts.map((t) => tokenizeLines(t, lang))));
  return rows.map((r, i) => ({ kind: r.kind, text: r.text, cls: (tokens[i] ?? []).filter((t) => t.cls).map((t) => t.cls), joined: (tokens[i] ?? []).map((t) => t.text).join("") }));
};

describe("sidesOf", () => {
  it("colours the old and the new version apart: a removed multi-line comment does not colour what follows", async () => {
    const out = await colours("/* one\n two */\nconst a = 1;\n", "const a = 1;\nconst b = 2;\n");
    expect(out.map((r) => r.kind)).toEqual(["del", "del", "ctx", "add"]);
    expect(out[0]!.cls).toEqual(["tk-comment"]);
    expect(out[1]!.cls).toEqual(["tk-comment"]);
    expect(out[2]!.cls[0]).toBe("tk-keyword");
    expect(out[3]!.cls[0]).toBe("tk-keyword");
  });

  it("the same when only the end of a string or comment goes", async () => {
    const out = await colours("/* note\n end */\nconst a = 1;\n", "/* note */\nconst a = 1;\n");
    expect(out.find((r) => r.text === "const a = 1;")!.cls[0]).toBe("tk-keyword");
    const str = await colours("const s = `a\nb`;\nreturn s;\n", "const s = 1;\nreturn s;\n");
    expect(str.map((r) => [r.kind, r.cls[0]])).toEqual([["del", "tk-keyword"], ["del", "tk-string"], ["add", "tk-keyword"], ["ctx", "tk-keyword"]]);
  });

  it("gives every row the tokens of its own text, whatever the line endings", async () => {
    for (const [a, b] of [["let a = 1;\r\nlet b = 2;\r\n", "let a = 1;\nlet c = 3;\n"], ["x\ny", "x\ny\nz\n"], ["", "let a;\n"], ["let a;\n", ""]] as const) {
      for (const r of await colours(a, b)) expect(r.joined).toBe(r.text);
    }
  });

  it("needs no old text when nothing was removed", () => {
    expect(sidesOf(diffRows("a\nb\n", "a\nx\nb\n")).texts).toEqual(["a\nx\nb", ""]);
  });
});

describe("places on screen", () => {
  const text = (n: number) => Array.from({ length: n }, (_, i) => `l${i + 1}`).join("\n");
  const rows = diffRows(text(300), text(300).replace("l100\n", "L100\n")); // rows 99 (del) and 100 (add)
  const { parts, lines } = place(foldRows(rows));

  it("a gap takes one line, rows one each", () => {
    expect(parts.map((p) => [p.gap, p.from, p.to, p.line])).toEqual([[true, 0, 95, 0], [false, 96, 103, 1], [true, 104, 300, 9]]);
    expect(lines).toBe(10);
    expect(lineOfRow(parts, 99)).toBe(4);
    expect(lineOfRow(parts, 50)).toBe(0);
    expect(lineOfRow(parts, 250)).toBe(9);
    expect([0, 1, 8, 9].map((l) => rowOfLine(parts, l))).toEqual([null, 96, 103, null]);
    expect(rowOfLine(place([{ from: 0, to: 4, gap: false }]).parts, 99)).toBe(4);
  });

  it("cuts a part in blocks", () => {
    expect(blocksOf({ from: 10, to: 64, gap: false, line: 3 })).toEqual([
      { from: 10, to: 34, line: 3 },
      { from: 35, to: 59, line: 28 },
      { from: 60, to: 64, line: 53 },
    ]);
  });

  it("line numbers are the new file's: a removed row takes the next line", () => {
    expect(newLineAt(rows, 99)).toBe(100);
    expect(newLineAt(rows, 100)).toBe(100);
    expect(newLineAt(rows, 101)).toBe(101);
    expect(rowOfNewLine(rows, 100)).toBe(100);
    expect(rowOfNewLine(rows, 9999)).toBe(300);
    expect(newLineAt(diffRows("a\nb\n", "a\n"), 1)).toBe(1);
    expect(newLineAt(diffRows("a\n", ""), 0)).toBe(1);
  });

  it("a copy has the shown rows only, exactly as they are", () => {
    const r = diffRows("", "a\n\n\tb  \nc\n");
    const all = [{ from: 0, to: 3, gap: false }];
    expect(textBetween(r, all, { row: 0, col: 0 }, { row: 3, col: Infinity })).toBe("a\n\n\tb  \nc");
    expect(textBetween(r, all, { row: 2, col: 1 }, { row: 2, col: 2 })).toBe("b");
    expect(textBetween(r, all, { row: 2, col: 1 }, { row: 3, col: 0 })).toBe("b  \n");
    expect(textBetween(r, [{ from: 0, to: 0, gap: false }, { from: 1, to: 2, gap: true }, { from: 3, to: 3, gap: false }], { row: 0, col: 0 }, { row: 3, col: 1 })).toBe("a\nc");
  });
});

describe("findInRows", () => {
  const rows = diffRows("", "Foo.bar(foo)\nnone\n(FOO) à\n");
  it("ignores case and takes the query literally", () => {
    expect(findInRows(rows, "foo")).toEqual([{ row: 0, start: 0, end: 3 }, { row: 0, start: 8, end: 11 }, { row: 2, start: 1, end: 4 }]);
    expect(findInRows(rows, "(foo)")).toHaveLength(2);
    expect(findInRows(rows, ".b")).toHaveLength(1);
    expect(findInRows(rows, "À")).toHaveLength(1);
    expect(findInRows(rows, "")).toEqual([]);
  });
});
