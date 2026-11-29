import { describe, expect, it } from "vitest";
import { ancestors, buildTree, filterTree, parentPath, visibleRows, TREE_TRUNCATED } from "./fileTree";

const PATHS = ["src", "src/b.ts", "src/A.tsx", "src/lib", "src/lib/x.ts", "README.md", "a.json", "file10.txt", "file2.txt"];

const names = (rows: { node: { name: string } }[]) => rows.map((r) => r.node.name);

describe("buildTree", () => {
  it("puts folders first, then names case-insensitively with numeric order", () => {
    const { root, truncated } = buildTree(PATHS);
    expect(truncated).toBe(false);
    expect(root.children.map((n) => n.name)).toEqual(["src", "a.json", "file2.txt", "file10.txt", "README.md"]);
    const src = root.children[0];
    expect(src.dir).toBe(true);
    expect(src.children.map((n) => n.name)).toEqual(["lib", "A.tsx", "b.ts"]);
  });

  it("marks a path as folder from its children even when the folder line is missing", () => {
    const { root } = buildTree(["docs/a.md"]);
    expect(root.children[0]).toMatchObject({ name: "docs", path: "docs", dir: true });
    expect(root.children[0].children[0]).toMatchObject({ path: "docs/a.md", dir: false });
  });

  it("reports the truncation marker and normalises separators", () => {
    const { root, truncated } = buildTree(["src\\a.ts", "", TREE_TRUNCATED]);
    expect(truncated).toBe(true);
    expect(root.children[0].children[0].path).toBe("src/a.ts");
  });
});

describe("filterTree", () => {
  const { root } = buildTree(PATHS);

  it("keeps matches with their parent folders", () => {
    const f = filterTree(root, "X.T")!;
    expect(names(visibleRows(f, new Set(), true))).toEqual(["src", "lib", "x.ts"]);
  });

  it("keeps a matching folder with all its content", () => {
    const f = filterTree(root, "lib")!;
    expect(names(visibleRows(f, new Set(), true))).toEqual(["src", "lib", "x.ts"]);
  });

  it("returns null when nothing matches and the tree when the query is empty", () => {
    expect(filterTree(root, "zzz")).toBeNull();
    expect(filterTree(root, "  ")).toBe(root);
  });
});

describe("visibleRows", () => {
  const { root } = buildTree(PATHS);

  it("only walks into expanded folders, with depth", () => {
    expect(names(visibleRows(root, new Set()))).toEqual(["src", "a.json", "file2.txt", "file10.txt", "README.md"]);
    const rows = visibleRows(root, new Set(["src", "src/lib"]));
    expect(rows.slice(0, 4).map((r) => [r.node.name, r.depth])).toEqual([
      ["src", 0],
      ["lib", 1],
      ["x.ts", 2],
      ["A.tsx", 1],
    ]);
  });

  it("opening the ancestors of the active file reveals it", () => {
    const rows = visibleRows(root, new Set(ancestors("src/lib/x.ts")));
    expect(rows.some((r) => r.node.path === "src/lib/x.ts")).toBe(true);
  });
});

describe("ancestors / parentPath", () => {
  it("lists parent folders from the top", () => {
    expect(ancestors("a/b/c.ts")).toEqual(["a", "a/b"]);
    expect(ancestors("c.ts")).toEqual([]);
    expect(parentPath("a/b/c.ts")).toBe("a/b");
    expect(parentPath("c.ts")).toBe("");
  });
});
