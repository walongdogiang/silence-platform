import { describe, expect, it } from "vitest";
import { countRows, diffRows, foldRows, hunksOf, splitLines, type DiffRow } from "./diffSummary";

const changes = (before: string, after: string) => diffRows(before, after).flatMap((r) => (r.kind === "ctx" ? [] : [{ kind: r.kind, text: r.text }]));
const diffHunks = (before: string, after: string) => hunksOf(diffRows(before, after));

describe("diffRows", () => {
  it("đếm một dòng đổi là +1 −1", () => {
    expect(countRows(diffRows("a = 70\nb = 2\n", "a = 30\nb = 2\n"))).toEqual({ added: 1, removed: 1 });
    expect(changes("a = 70\nb = 2\n", "a = 30\nb = 2\n")).toEqual([
      { kind: "del", text: "a = 70" },
      { kind: "add", text: "a = 30" },
    ]);
  });

  it("file mới chỉ có dòng thêm, không đổi thì chỉ có dòng nền", () => {
    expect(countRows(diffRows("", "x\ny\n"))).toEqual({ added: 2, removed: 0 });
    expect(diffRows("x\n", "x\n")).toEqual([{ kind: "ctx", text: "x", oldNo: 1, newNo: 1 }]);
    expect(diffRows("", "")).toEqual([]);
  });

  it("chèn giữa file không đánh dấu dòng khác", () => {
    expect(changes("a\nc\n", "a\nb\nc\n")).toEqual([{ kind: "add", text: "b" }]);
  });

  it("ignores line endings and the newline at the end", () => {
    expect(changes("a\r\nb\r\n", "a\nb")).toEqual([]);
    expect(splitLines("a\r\n\r\nb\r\n")).toEqual(["a", "", "b"]);
  });

  it("puts removed lines before added ones in every changed block (the changed-word marks rely on it)", () => {
    const rows = diffRows("a\nb\nc\nd\n", "1\n2\nc\n3\n");
    expect(rows.map((r) => r.kind)).toEqual(["del", "del", "add", "add", "ctx", "del", "add"]);
  });

  it("gives both versions back with their line numbers, with the fewest changes (random texts)", () => {
    let seed = 7;
    const next = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    const text = () => Array.from({ length: next(14) }, () => "abcd"[next(4)]);
    const common = (a: string[], b: string[]): number[][] => {
      const t = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
      for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) t[i]![j] = a[i] === b[j] ? t[i + 1]![j + 1]! + 1 : Math.max(t[i + 1]![j]!, t[i]![j + 1]!);
      return t;
    };
    for (let k = 0; k < 400; k++) {
      const a = text() as string[];
      const b = text() as string[];
      const rows = diffRows(a.map((x) => `${x}\n`).join(""), b.map((x) => `${x}\n`).join(""));
      const old = rows.filter((r) => r.kind !== "add");
      const now = rows.filter((r) => r.kind !== "del");
      expect(old.map((r) => r.text)).toEqual(a);
      expect(now.map((r) => r.text)).toEqual(b);
      expect(old.map((r) => r.oldNo)).toEqual(a.map((_, i) => i + 1));
      expect(now.map((r) => r.newNo)).toEqual(b.map((_, i) => i + 1));
      expect(rows.filter((r) => r.kind === "ctx")).toHaveLength(common(a, b)[0]![0]!);
    }
  });

  it("finds single changes spread over a 5,000-line file (they used to show as all removed + all added)", () => {
    const before = Array.from({ length: 5000 }, (_, i) => `line ${i}`);
    const after = before.map((l, i) => (i % 7 === 3 ? `${l} x` : l));
    expect(countRows(diffRows(before.join("\n"), after.join("\n")))).toEqual({ added: 714, removed: 714 });
  });

  it("two unrelated large files are all removed, all added, without a long search", () => {
    const rows = diffRows(Array.from({ length: 9000 }, (_, i) => `a${i}`).join("\n"), Array.from({ length: 9000 }, (_, i) => `b${i}`).join("\n"));
    expect(countRows(rows)).toEqual({ added: 9000, removed: 9000 });
  });
});

describe("foldRows", () => {
  const rows = (kinds: string): DiffRow[] => [...kinds].map((k, i) => ({ kind: k === "+" ? "add" : "ctx", text: String(i) }));
  const parts = (kinds: string) => foldRows(rows(kinds), 1).map((p) => `${p.gap ? "gap" : "show"} ${p.from}-${p.to}`);

  it("folds before, between and after the changes", () => {
    expect(parts("....+....+....")).toEqual(["gap 0-2", "show 3-5", "gap 6-7", "show 8-10", "gap 11-13"]);
  });

  it("shows a gap of one line instead of folding it", () => {
    expect(parts("..+...+..")).toEqual(["show 0-8"]);
  });

  it("has nothing to show without a change", () => {
    expect(parts("....")).toEqual([]);
  });
});

describe("diffHunks", () => {
  const before = Array.from({ length: 20 }, (_, i) => `l${i + 1}`).join("\n") + "\n";

  it("một dòng đổi giữa file có 3 dòng ngữ cảnh mỗi bên và số dòng đúng", () => {
    const after = before.replace("l10\n", "L10\n");
    const hs = diffHunks(before, after);
    expect(hs).toHaveLength(1);
    expect(hs[0].skippedBefore).toBe(6);
    expect(hs[0].rows.map((r) => r.kind)).toEqual(["ctx", "ctx", "ctx", "del", "add", "ctx", "ctx", "ctx"]);
    expect(hs[0].rows[3]).toEqual({ kind: "del", text: "l10", oldNo: 10 });
    expect(hs[0].rows[4]).toEqual({ kind: "add", text: "L10", newNo: 10 });
    expect(hs[0].rows[7]).toMatchObject({ text: "l13", oldNo: 13, newNo: 13 });
  });

  it("hai thay đổi xa nhau tách thành 2 hunk", () => {
    const after = before.replace("l2\n", "X\n").replace("l18\n", "Y\n");
    const hs = diffHunks(before, after);
    expect(hs).toHaveLength(2);
    expect(hs[0].skippedBefore).toBe(0);
    expect(hs[1].skippedBefore).toBe(9); // l7..l15
  });

  it("file mới chỉ có dòng thêm, đánh số từ 1", () => {
    const hs = diffHunks("", "a\nb\n");
    expect(hs[0].rows).toEqual([
      { kind: "add", text: "a", newNo: 1 },
      { kind: "add", text: "b", newNo: 2 },
    ]);
  });

  it("không đổi thì không có hunk", () => {
    expect(diffHunks("x\n", "x\n")).toEqual([]);
  });
});
