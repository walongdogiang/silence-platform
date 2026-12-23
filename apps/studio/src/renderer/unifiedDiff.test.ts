import { describe, expect, it } from "vitest";
import { inlineChanges, looksLikeDiff, parseUnifiedDiffs } from "./unifiedDiff";

/** Diff của một file. */
const parseUnifiedDiff = (text: string) => {
  const files = parseUnifiedDiffs(text);
  expect(files.length).toBeLessThanOrEqual(1);
  return files[0] ?? null;
};

const CALC = "--- a/calculator.py\n+++ b/calculator.py\n@@ -5 +5 @@\n-b = 10\n+b = 120\n";

describe("looksLikeDiff", () => {
  it("nhận fence diff/patch hoặc nội dung có @@ / ---+++", () => {
    expect(looksLikeDiff("diff", "x")).toBe(true);
    expect(looksLikeDiff(undefined, CALC)).toBe(true);
    expect(looksLikeDiff("python", "a = 1\nb = 2")).toBe(false);
  });
});

describe("parseUnifiedDiff", () => {
  it("diff calculator.py: path, số dòng, đếm +/−", () => {
    const d = parseUnifiedDiff(CALC)!;
    expect(d.path).toBe("calculator.py");
    expect(d.added).toBe(1);
    expect(d.removed).toBe(1);
    expect(d.hunks).toHaveLength(1);
    expect(d.hunks[0].skippedBefore).toBe(4);
    expect(d.hunks[0].rows).toEqual([
      { kind: "del", text: "b = 10", oldNo: 5 },
      { kind: "add", text: "b = 120", newNo: 5 },
    ]);
  });

  it("nhiều hunk có skippedBefore và ngữ cảnh đánh số", () => {
    const d = parseUnifiedDiff(
      "@@ -1,2 +1,2 @@\n a\n-b\n+B\n@@ -10,2 +10,2 @@\n x\n-y\n+Y\n",
    )!;
    expect(d.hunks).toHaveLength(2);
    expect(d.hunks[0].rows[0]).toEqual({ kind: "ctx", text: "a", oldNo: 1, newNo: 1 });
    expect(d.hunks[1].skippedBefore).toBe(7);
    expect(d.hunks[1].rows[2]).toEqual({ kind: "add", text: "Y", newNo: 11 });
  });

  it("không có @@ vẫn ra hàng nhưng không số dòng", () => {
    const d = parseUnifiedDiff("-old\n+new\n")!;
    expect(d.hunks[0].rows).toEqual([
      { kind: "del", text: "old" },
      { kind: "add", text: "new" },
    ]);
  });

  it("file mới lấy path từ +++ khi --- là /dev/null", () => {
    expect(parseUnifiedDiff("--- /dev/null\n+++ b/src/x.ts\n@@ -0,0 +1 @@\n+a\n")!.path).toBe("src/x.ts");
  });

  it("không có dòng +/− thì null", () => {
    expect(parseUnifiedDiff("@@ -1 +1 @@\n a\n")).toBeNull();
  });

  it("dòng nội dung `-- …` / `++ …` đứng đầu khối là dòng xoá/thêm, không phải đầu file (T-288)", () => {
    const d = parseUnifiedDiff("--- a/q.sql\n+++ b/q.sql\n@@ -7,2 +7,2 @@\n--- ghi chú\n+++ x\n select 1;\n")!;
    expect(d.path).toBe("q.sql");
    expect([d.added, d.removed]).toEqual([1, 1]);
    expect(d.hunks[0].rows).toEqual([
      { kind: "del", text: "-- ghi chú", oldNo: 7 },
      { kind: "add", text: "++ x", newNo: 7 },
      { kind: "ctx", text: "select 1;", oldNo: 8, newNo: 8 },
    ]);
  });

  it("khối bắt đầu bằng `+++ x`, và cặp giống đầu file ở cuối khối đủ số dòng, vẫn là nội dung", () => {
    const d = parseUnifiedDiff("@@ -0,0 +1 @@\n+++ x\n@@ -5,2 +6,2 @@\n a\n--- n\n+++ n\n@@ -9 +10 @@\n-b\n+c\n")!;
    expect([d.added, d.removed]).toEqual([3, 2]);
    expect(d.hunks[0].rows).toEqual([{ kind: "add", text: "++ x", newNo: 1 }]);
    expect(d.hunks[1].rows.slice(1)).toEqual([
      { kind: "del", text: "-- n", oldNo: 6 },
      { kind: "add", text: "++ n", newNo: 7 },
    ]);
  });

  it("không có @@: `--- ghi chú` không kèm `+++` là dòng xoá, cả khi đứng sau đầu file", () => {
    for (const head of ["", "--- a/q.sql\n+++ b/q.sql\n"]) {
      const d = parseUnifiedDiff(`${head}--- ghi chú\n+-- mới\n`)!;
      expect(d.hunks[0].rows).toEqual([
        { kind: "del", text: "-- ghi chú" },
        { kind: "add", text: "-- mới" },
      ]);
    }
  });

  it("đầu file của git: file mới, file xoá", () => {
    const add = parseUnifiedDiff(
      "diff --git a/n.ts b/n.ts\nnew file mode 100644\nindex 000..abc\n--- /dev/null\n+++ b/n.ts\n@@ -0,0 +1 @@\n+a\n",
    )!;
    expect(add).toMatchObject({ path: "n.ts", added: 1, removed: 0 });
    expect(add.hunks[0].rows).toEqual([{ kind: "add", text: "a", newNo: 1 }]);
    const del = parseUnifiedDiff(
      "diff --git a/o.ts b/o.ts\ndeleted file mode 100644\n--- a/o.ts\n+++ /dev/null\n@@ -1 +0,0 @@\n-a\n",
    )!;
    expect(del).toMatchObject({ path: "o.ts", added: 0, removed: 1 });
    expect(del.hunks[0].rows).toHaveLength(1);
  });
});

describe("parseUnifiedDiffs: nhiều file trong một khối", () => {
  const file = (name: string, git: boolean, hunk: string) =>
    `${git ? `diff --git a/${name} b/${name}\nindex 1..2 100644\n` : ""}--- a/${name}\n+++ b/${name}\n${hunk}-a\n+b\n`;

  it.each([
    ["có diff --git", true, "@@ -3 +3 @@\n"],
    ["không có diff --git", false, "@@ -3 +3 @@\n"],
    ["AI ghi thừa số dòng", false, "@@ -3,9 +3,9 @@\n"],
    ["không có @@", false, ""],
  ])("%s", (_name, git, hunk) => {
    const parts = [file("x.ts", git, hunk), file("y.ts", git, hunk)];
    const files = parseUnifiedDiffs(parts.join(""));
    expect(files.map((f) => f.path)).toEqual(["x.ts", "y.ts"]);
    expect(files.map((f) => f.text)).toEqual(parts);
    for (const f of files) {
      expect([f.added, f.removed]).toEqual([1, 1]);
      expect(f.hunks).toHaveLength(1);
      expect(f.hunks[0].skippedBefore).toBe(hunk ? 2 : 0);
      expect(f.hunks[0].rows.map((r) => r.text)).toEqual(["a", "b"]);
    }
  });

  it("file chỉ đổi tên vẫn có tên trong danh sách", () => {
    const files = parseUnifiedDiffs(
      `diff --git a/o.ts b/n.ts\nsimilarity index 100%\nrename from o.ts\nrename to n.ts\n${file("y.ts", true, "@@ -3 +3 @@\n")}`,
    );
    expect(files.map((f) => [f.path, f.added, f.hunks.length])).toEqual([["n.ts", 0, 0], ["y.ts", 1, 1]]);
  });
});

describe("inlineChanges", () => {
  it("tô đúng phần đổi 10 → 120", () => {
    const d = parseUnifiedDiff(CALC)!;
    const m = inlineChanges(d.hunks[0].rows);
    expect(m.get(0)).toEqual([4, 6]); // "10"
    expect(m.get(1)).toEqual([4, 7]); // "120"
  });

  it("dòng khác hẳn nhau thì không tô", () => {
    const m = inlineChanges([
      { kind: "del", text: "alpha" },
      { kind: "add", text: "zzzzz" },
    ]);
    expect(m.size).toBe(0);
  });
});
