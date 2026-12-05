import { describe, expect, it } from "vitest";
import { ancestors, buildTree, CHANGED_ALL, dirsToReload, filterTree, folderBadges, joinPath, mergeBadges, parentPath, treeFromDirs, visibleRows, TREE_TRUNCATED, type DirState } from "./fileTree";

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

describe("treeFromDirs", () => {
  const ok = (entries: { name: string; dir: boolean }[]): DirState => ({ status: "ok", entries });

  it("keeps an empty folder a folder and leaves unread folders without children", () => {
    const dirs = new Map<string, DirState>([
      ["", ok([{ name: "b.txt", dir: false }, { name: "empty", dir: true }, { name: "src", dir: true }, { name: "lib", dir: true }])],
      ["empty", ok([])],
      ["src", ok([{ name: "x.ts", dir: false }, { name: "deep", dir: true }])],
      ["lib", { status: "loading" }],
    ]);
    const root = treeFromDirs(dirs);
    expect(root.children.map((n) => [n.name, n.dir])).toEqual([["empty", true], ["lib", true], ["src", true], ["b.txt", false]]);
    expect(root.children[0].children).toEqual([]);
    expect(root.children[1].children).toEqual([]);
    const src = root.children[2];
    expect(src.children.map((n) => n.path)).toEqual(["src/deep", "src/x.ts"]);
    expect(src.children[0]).toMatchObject({ dir: true, children: [] });
  });

  it("is empty before the root is read, and shows open folders through visibleRows", () => {
    expect(treeFromDirs(new Map()).children).toEqual([]);
    const root = treeFromDirs(new Map([["", ok([{ name: "a", dir: true }])], ["a", ok([{ name: "f", dir: false }])]]));
    expect(names(visibleRows(root, new Set()))).toEqual(["a"]);
    expect(names(visibleRows(root, new Set(["a"])))).toEqual(["a", "f"]);
  });

  it("joins paths from the root", () => {
    expect(joinPath("", "a")).toBe("a");
    expect(joinPath("a/b", "c")).toBe("a/b/c");
  });
});

describe("git badges", () => {
  it("lets the open diff win over git for the same file", () => {
    const git = [
      { path: "a.ts", status: "U" as const },
      { path: "b.ts", status: "M" as const },
    ];
    expect(mergeBadges(git, { "a.ts": "A", "c.ts": "M" })).toEqual({ "a.ts": "A", "b.ts": "M", "c.ts": "M" });
    expect(mergeBadges([])).toEqual({});
  });

  it("colours a folder by its strongest change: M over D over A/U", () => {
    const dirs = folderBadges({ "src/new.ts": "U", "src/lib/gone.ts": "D", "src/lib/x.ts": "A", "docs/a.md": "A", "app/z.ts": "D", "app/y.ts": "M" });
    expect(dirs.get("src")).toBe("D");
    expect(dirs.get("src/lib")).toBe("D");
    expect(dirs.get("docs")).toBe("A");
    expect(dirs.get("app")).toBe("M");
    expect(dirs.has("")).toBe(false);
  });
});

describe("dirsToReload", () => {
  const ok: DirState = { status: "ok", entries: [] };
  const dirs = new Map<string, DirState>([["", ok], ["src", ok], ["src/a", ok], ["docs", { status: "error", message: "x" }]]);
  const expanded = new Set(["src", "docs"]);

  it("reads open folders again, forgets closed ones, skips folders never read", () => {
    expect(dirsToReload(["", "src", "src/a", "lib"], dirs, expanded)).toEqual({ reload: ["", "src"], drop: ["src/a"] });
  });

  it("re-reads an open folder that failed before", () => {
    expect(dirsToReload(["docs"], dirs, expanded)).toEqual({ reload: ["docs"], drop: [] });
  });

  it("treats the all marker as every folder already read", () => {
    expect(dirsToReload([CHANGED_ALL], dirs, expanded)).toEqual({ reload: ["", "src", "docs"], drop: ["src/a"] });
  });

  it("does nothing for a git-only change", () => {
    expect(dirsToReload([], dirs, expanded)).toEqual({ reload: [], drop: [] });
  });
});
