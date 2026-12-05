/**
 * Cây file của Explorer. Bình thường dựng từ các thư mục đã đọc bằng `fs.list` (T-085, `treeFromDirs`);
 * khi lọc thì dựng từ danh sách đường dẫn của `fs.tree` (mỗi dòng một đường dẫn, `/`; `buildTree`).
 */

export type TreeNode = { name: string; path: string; dir: boolean; children: TreeNode[] };
export type TreeRow = { node: TreeNode; depth: number };

/** Dòng lõi/Engine thêm vào cuối khi cây bị cắt ở `max_entries`. */
export const TREE_TRUNCATED = "...truncated...";

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

/** Thư mục trước, rồi theo tên (không phân biệt hoa thường, số theo giá trị) như VS Code. */
function sortNodes(nodes: TreeNode[]) {
  nodes.sort((a, b) => (a.dir === b.dir ? collator.compare(a.name, b.name) : a.dir ? -1 : 1));
  for (const n of nodes) if (n.children.length) sortNodes(n.children);
}

/**
 * Dựng cây từ đường dẫn. Một mục là thư mục khi có đường dẫn khác nằm trong nó
 * (`fs.tree` liệt kê cả thư mục lẫn file; thư mục rỗng trông như file).
 */
export function buildTree(paths: string[]): { root: TreeNode; truncated: boolean } {
  const root: TreeNode = { name: "", path: "", dir: true, children: [] };
  const byPath = new Map<string, TreeNode>([["", root]]);
  let truncated = false;
  for (const raw of paths) {
    const p = raw.trim().replace(/\\/g, "/").replace(/^\.\/|\/+$/g, "");
    if (!p) continue;
    if (p === TREE_TRUNCATED) {
      truncated = true;
      continue;
    }
    const parts = p.split("/");
    let parent = root;
    for (let i = 0; i < parts.length; i++) {
      const sub = parts.slice(0, i + 1).join("/");
      let node = byPath.get(sub);
      if (!node) {
        node = { name: parts[i], path: sub, dir: false, children: [] };
        byPath.set(sub, node);
        parent.children.push(node);
      }
      if (i < parts.length - 1) node.dir = true;
      parent = node;
    }
  }
  sortNodes(root.children);
  return { root, truncated };
}

/** Một mục của `fs.list`; `dir: true` cả khi thư mục rỗng. */
export type DirEntry = { name: string; dir: boolean };
/** Trạng thái một thư mục trong Explorer: đang đọc, đã đọc, hay lỗi. Chưa có trong map = chưa đọc. */
export type DirState = { status: "loading" } | { status: "ok"; entries: DirEntry[] } | { status: "error"; message: string };

/** Đường dẫn con: `joinPath("", "a") = "a"`, `joinPath("a", "b") = "a/b"`. */
export function joinPath(parent: string, name: string): string {
  return parent ? `${parent}/${name}` : name;
}

/**
 * Dựng cây từ các thư mục đã đọc (khoá `""` = gốc). Thư mục chưa đọc, đang đọc hay lỗi
 * vẫn là thư mục (`dir: true`) nhưng chưa có con.
 */
export function treeFromDirs(dirs: ReadonlyMap<string, DirState>): TreeNode {
  const build = (path: string): TreeNode[] => {
    const st = dirs.get(path);
    if (st?.status !== "ok") return [];
    const kids = st.entries.map((e) => {
      const p = joinPath(path, e.name);
      return { name: e.name, path: p, dir: e.dir, children: e.dir ? build(p) : [] };
    });
    kids.sort((a, b) => (a.dir === b.dir ? collator.compare(a.name, b.name) : a.dir ? -1 : 1));
    return kids;
  };
  return { name: "", path: "", dir: true, children: build("") };
}

/**
 * Giữ mục có tên chứa `q` (không phân biệt hoa thường) cùng các thư mục cha của nó;
 * thư mục có tên khớp thì giữ cả nội dung. Không còn gì → `null`.
 */
export function filterTree(node: TreeNode, q: string): TreeNode | null {
  const needle = q.trim().toLowerCase();
  if (!needle) return node;
  const walk = (n: TreeNode): TreeNode | null => {
    if (n.path && n.name.toLowerCase().includes(needle)) return n;
    if (!n.dir) return null;
    const kids = n.children.map(walk).filter((c): c is TreeNode => c !== null);
    return kids.length || !n.path ? { ...n, children: kids } : null;
  };
  const out = walk(node);
  return out && (out.children.length || out.path) ? out : null;
}

/** Các thư mục cha cần mở để thấy `path`: `a/b/c.ts` → `["a", "a/b"]`. */
export function ancestors(path: string): string[] {
  const parts = path.replace(/\\/g, "/").split("/").filter(Boolean);
  return parts.slice(0, -1).map((_, i) => parts.slice(0, i + 1).join("/"));
}

/** Các hàng đang thấy (duyệt sâu, chỉ vào thư mục đang mở). `allOpen` dùng khi đang lọc. */
export function visibleRows(root: TreeNode, expanded: ReadonlySet<string>, allOpen = false): TreeRow[] {
  const out: TreeRow[] = [];
  const walk = (nodes: TreeNode[], depth: number) => {
    for (const n of nodes) {
      out.push({ node: n, depth });
      if (n.dir && (allOpen || expanded.has(n.path))) walk(n.children, depth + 1);
    }
  };
  walk(root.children, 0);
  return out;
}

/** Thư mục cha trực tiếp (`""` ở gốc). */
export function parentPath(path: string): string {
  const i = path.lastIndexOf("/");
  return i < 0 ? "" : path.slice(0, i);
}

/** Nhãn của Explorer như VS Code: Sửa, Thêm, Chưa theo dõi, Đã xoá (T-086). */
export type Badge = "M" | "A" | "U" | "D";

/** Nhãn git của cả workspace (`fs.git_status`), rồi nhãn diff của chat đang mở đè lên đúng file đó. */
export function mergeBadges(git: readonly { path: string; status: Badge }[], diff: Readonly<Record<string, Badge>> = {}): Record<string, Badge> {
  const out: Record<string, Badge> = {};
  for (const f of git) out[f.path] = f.status;
  return { ...out, ...diff };
}

/** Ưu tiên màu chấm của thư mục: Sửa > Đã xoá > Thêm / Chưa theo dõi. */
const DIR_RANK: Record<Badge, number> = { M: 3, D: 2, A: 1, U: 1 };

/** Mỗi thư mục chứa file có nhãn → nhãn quyết định màu chấm của nó. */
export function folderBadges(badges: Readonly<Record<string, Badge>>): Map<string, Badge> {
  const out = new Map<string, Badge>();
  for (const [p, b] of Object.entries(badges)) {
    for (const a of ancestors(p)) {
      const cur = out.get(a);
      if (!cur || DIR_RANK[b] > DIR_RANK[cur]) out.set(a, b);
    }
  }
  return out;
}

/** `fs.changed` folder meaning "too many changes, read everything again" (T-109). */
export const CHANGED_ALL = "*";

/**
 * What the Explorer does with one `fs.changed` (T-109): folders already read that changed are read
 * again when they are open (the root always is), and forgotten when closed (opening reads them fresh).
 * Folders never read are left alone. `["*"]` = every folder already read changed.
 */
export function dirsToReload(changed: readonly string[], dirs: ReadonlyMap<string, DirState>, expanded: ReadonlySet<string>): { reload: string[]; drop: string[] } {
  const hit = changed.includes(CHANGED_ALL) ? [...dirs.keys()] : changed.filter((d) => dirs.has(d));
  const reload: string[] = [];
  const drop: string[] = [];
  for (const d of new Set(hit)) (d === "" || expanded.has(d) ? reload : drop).push(d);
  return { reload, drop };
}
