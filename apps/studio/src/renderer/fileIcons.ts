/**
 * Icon theo loại file / thư mục cho Explorer. SVG chép từ material-icon-theme (MIT,
 * `assets/file-icons/LICENSE.material-icon-theme`), nạp cục bộ vì CSP chỉ cho `self`.
 * Thứ tự tra: tên file chính xác → mẫu tên → đuôi file → icon chung.
 */

/** Tên file chính xác (chữ thường) → icon. */
const BY_NAME: Record<string, string> = {
  dockerfile: "docker",
  ".dockerignore": "docker",
  "docker-compose.yml": "docker",
  "docker-compose.yaml": "docker",
  "compose.yml": "docker",
  "compose.yaml": "docker",
  ".gitignore": "git",
  ".gitattributes": "git",
  ".gitmodules": "git",
  ".gitkeep": "git",
  "package.json": "nodejs",
  "package-lock.json": "lock",
  "yarn.lock": "lock",
  "pnpm-lock.yaml": "lock",
  "cargo.lock": "lock",
  "cargo.toml": "rust",
  ".npmrc": "npm",
  ".npmignore": "npm",
  "tsconfig.json": "tsconfig",
  "jsconfig.json": "tsconfig",
  "readme.md": "readme",
  readme: "readme",
  license: "license",
  "license.md": "license",
  "license.txt": "license",
  "claude.md": "claude",
  ".prettierrc": "prettier",
  ".prettierignore": "prettier",
  ".eslintrc": "eslint",
  ".eslintignore": "eslint",
  ".editorconfig": "settings",
  "favicon.ico": "favicon",
};

/** Mẫu tên (thử theo thứ tự). */
const BY_PATTERN: [RegExp, string][] = [
  [/^\.env(\..+)?$/, "tune"],
  [/^tsconfig\..+\.json$/, "tsconfig"],
  [/^vite\.config\.[cm]?[jt]s$/, "vite"],
  [/^vitest\.config\.[cm]?[jt]s$/, "vitest"],
  [/^eslint\.config\.[cm]?[jt]s$|^\.eslintrc\..+$/, "eslint"],
  [/^prettier\.config\.[cm]?[jt]s$|^\.prettierrc\..+$/, "prettier"],
  [/\.(test|spec)\.tsx?$/, "test-ts"],
  [/\.(test|spec)\.[cm]?jsx?$/, "test-js"],
  [/^tsconfig.*\.json$/, "tsconfig"],
];

/** Đuôi file (chữ thường) → icon. */
const BY_EXT: Record<string, string> = {
  ts: "typescript", mts: "typescript", cts: "typescript", tsx: "react_ts",
  js: "javascript", mjs: "javascript", cjs: "javascript", jsx: "react",
  json: "json", jsonc: "json", json5: "json",
  html: "html", htm: "html",
  css: "css", scss: "sass", sass: "sass", less: "less",
  md: "markdown", markdown: "markdown", mdx: "markdown",
  py: "python", pyw: "python",
  rs: "rust", go: "go", java: "java", cs: "csharp", php: "php", rb: "ruby",
  c: "c", h: "c", cc: "cpp", cpp: "cpp", cxx: "cpp", hpp: "cpp",
  kt: "kotlin", kts: "kotlin", swift: "swift", dart: "dart", lua: "lua",
  vue: "vue", svelte: "svelte", graphql: "graphql", gql: "graphql",
  xml: "xml", svg: "svg",
  yml: "yaml", yaml: "yaml", toml: "toml", ini: "settings", cfg: "settings", conf: "settings", env: "tune",
  sql: "database", db: "database", sqlite: "database",
  sh: "console", bash: "console", zsh: "console", bat: "console", cmd: "console",
  ps1: "powershell", psm1: "powershell", psd1: "powershell",
  png: "image", jpg: "image", jpeg: "image", gif: "image", webp: "image", bmp: "image", avif: "image", ico: "favicon",
  mp3: "audio", wav: "audio", ogg: "audio", flac: "audio", m4a: "audio",
  mp4: "video", webm: "video", mov: "video", mkv: "video", avi: "video",
  pdf: "pdf",
  zip: "zip", gz: "zip", tgz: "zip", rar: "zip", "7z": "zip", tar: "zip",
  lock: "lock",
  txt: "document", rtf: "document",
  log: "log",
};

/** Tên thư mục (chữ thường) → icon thư mục (có bản `-open`). */
const FOLDERS: Record<string, string> = {
  src: "folder-src", source: "folder-src",
  public: "folder-public", static: "folder-public",
  dist: "folder-dist", build: "folder-dist", out: "folder-dist", release: "folder-dist",
  node_modules: "folder-node",
  ".git": "folder-git",
  ".github": "folder-github",
  docs: "folder-docs", doc: "folder-docs",
  test: "folder-test", tests: "folder-test", __tests__: "folder-test", spec: "folder-test", evals: "folder-test",
  images: "folder-images", image: "folder-images", img: "folder-images", assets: "folder-images", icons: "folder-images",
  scripts: "folder-scripts", script: "folder-scripts",
  ".vscode": "folder-vscode",
  ".claude": "folder-claude",
  config: "folder-config", configs: "folder-config", ".config": "folder-config",
  components: "folder-components",
  lib: "folder-lib", libs: "folder-lib", packages: "folder-lib", crates: "folder-lib",
  utils: "folder-utils", util: "folder-utils", helpers: "folder-utils",
};

/** Tên icon (không đuôi `.svg`) cho một mục của cây. */
export function iconName(name: string, dir: boolean, open = false): string {
  const n = name.toLowerCase();
  if (dir) {
    const base = FOLDERS[n] ?? "folder";
    return open ? `${base}-open` : base;
  }
  if (BY_NAME[n]) return BY_NAME[n];
  for (const [re, icon] of BY_PATTERN) if (re.test(n)) return icon;
  const dot = n.lastIndexOf(".");
  const ext = dot > 0 ? n.slice(dot + 1) : "";
  return BY_EXT[ext] ?? "file";
}

/** Mọi tên icon bảng tra có thể trả (để test kiểm file SVG có đủ). */
export function allIconNames(): string[] {
  const folders = ["folder", ...Object.values(FOLDERS)].flatMap((f) => [f, `${f}-open`]);
  return [...new Set(["file", ...Object.values(BY_NAME), ...BY_PATTERN.map(([, i]) => i), ...Object.values(BY_EXT), ...folders])];
}

const URLS = import.meta.glob("./assets/file-icons/*.svg", { eager: true, query: "?url", import: "default" }) as Record<string, string>;

/** URL của SVG (Vite nhúng file nhỏ thành `data:`). */
export function iconUrl(name: string, dir: boolean, open = false): string {
  return URLS[`./assets/file-icons/${iconName(name, dir, open)}.svg`] ?? URLS["./assets/file-icons/file.svg"];
}
