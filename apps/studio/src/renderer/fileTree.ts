/** Cây file của Explorer, dựng từ danh sách đường dẫn của `fs.tree` (mỗi dòng một đường dẫn, `/`). */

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
