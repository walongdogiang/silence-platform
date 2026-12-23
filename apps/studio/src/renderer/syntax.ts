import { useEffect, useMemo, useRef, useState } from "react";
import type { SliceTokenizer } from "./shiki";

export type Tok = { text: string; cls: string };

/** Alias fence / đuôi file → id ngôn ngữ trong `shiki.ts → LANGS`. */
const LANG: Record<string, string> = {
  py: "python", python: "python", pyw: "python",
  ts: "typescript", tsx: "tsx", typescript: "typescript", mts: "typescript", cts: "typescript",
  js: "javascript", jsx: "jsx", mjs: "javascript", cjs: "javascript", javascript: "javascript", node: "javascript",
  rs: "rust", rust: "rust",
  go: "go", golang: "go",
  java: "java", kt: "kotlin", kts: "kotlin", kotlin: "kotlin", swift: "swift",
  c: "c", h: "cpp", cc: "cpp", cpp: "cpp", cxx: "cpp", hpp: "cpp", "c++": "cpp",
  cs: "csharp", csharp: "csharp",
  rb: "ruby", ruby: "ruby", php: "php",
  json: "json", jsonc: "jsonc", json5: "jsonc",
  css: "css", scss: "scss", less: "less",
  html: "html", htm: "html", vue: "vue", svelte: "svelte",
  xml: "xml", svg: "xml",
  md: "markdown", markdown: "markdown",
  sh: "shell", bash: "shell", zsh: "shell", shell: "shell", console: "shell",
  ps1: "powershell", psm1: "powershell", powershell: "powershell", pwsh: "powershell",
  bat: "bat", cmd: "bat",
  yaml: "yaml", yml: "yaml",
  toml: "toml", ini: "ini", cfg: "ini", conf: "ini", env: "dotenv",
  gitignore: "ignore", ignore: "ignore", dockerignore: "ignore", npmignore: "ignore", prettierignore: "ignore", eslintignore: "ignore",
  sql: "sql", dockerfile: "dockerfile", graphql: "graphql", gql: "graphql",
  lua: "lua", r: "r", dart: "dart", scala: "scala",
};

/** Id ngôn ngữ từ tên fence (`python`) hoặc đường dẫn (`src/a.tsx`). */
export function languageFor(hint: string | undefined): string {
  if (!hint) return "plaintext";
  const h = hint.trim().toLowerCase();
  if (LANG[h]) return LANG[h];
  const base = h.split(/[\\/]/).pop() ?? h;
  if (base === "dockerfile" || base.startsWith("dockerfile.")) return "dockerfile";
  // Dotfiles: `.gitignore`-style lists and `.env*` (VS Code colours their `#` comments).
  if (/^\.[a-z]*ignore$/.test(base)) return "ignore";
  if (/^\.env(\..+)?$/.test(base)) return "dotenv";
  const ext = base.includes(".") ? base.slice(base.lastIndexOf(".") + 1) : "";
  return LANG[ext] ?? "plaintext";
}

/** Above either limit a text stays plain: colouring it would keep the CPU busy for many seconds. */
const MAX_LINES = 20_000;
const MAX_CHARS = 1_000_000;

export function tooLargeForColours(text: string): boolean {
  if (text.length > MAX_CHARS) return true;
  let n = 0;
  for (let i = text.indexOf("\n"); i >= 0; i = text.indexOf("\n", i + 1)) if (++n >= MAX_LINES) return true;
  return false;
}

/** Work this long, then let the window paint and take input. */
const SLICE_MS = 12;
/** Between two reports of a long text. */
const PART_MS = 150;

const pause = () => new Promise<void>((r) => setTimeout(r, 0));
const plain = (line: string): Tok[] => [{ text: line, cls: "" }];

/** Languages of the fenced blocks in a markdown text: their grammars are loaded with it. */
function fences(text: string): string[] {
  const langs = [...text.matchAll(/^\s*(?:```|~~~)[ \t]*([\w+#.-]+)/gm)].map((m) => languageFor(m[1]));
  return [...new Set(langs)].filter((l) => l !== "plaintext");
}

/**
 * Tokens per line of `text` (split on `\n`; a trailing `\r` stays, so the pieces always join to the line).
 * Works in slices so a long file never freezes the window; `onPart` gets the lines done so far, first
 * after the first slice. An aborted run stops at the next slice and returns what it has.
 */
export async function tokenizeLines(text: string, lang: string, opts: { onPart?: (lines: Tok[][]) => void; signal?: AbortSignal } = {}): Promise<Tok[][]> {
  const lines = text.split("\n");
  if (lang === "plaintext" || tooLargeForColours(text)) return lines.map(plain);
  const { sliceTokenizer } = await import("./shiki");
  const tokenize: SliceTokenizer = await sliceTokenizer(lang, lang === "markdown" ? fences(text) : []);
  const out: Tok[][] = [];
  let size = 10; // small first: the first lines also build the grammar
  let reported = 0;
  let began = performance.now();
  while (out.length < lines.length && !opts.signal?.aborted) {
    const slice = lines.slice(out.length, out.length + size);
    const t0 = performance.now();
    const got = tokenize(slice.map((l) => (l.endsWith("\r") ? l.slice(0, -1) : l)).join("\n"));
    slice.forEach((line, i) => out.push(!got[i]?.length ? plain(line) : line.endsWith("\r") ? [...got[i], { text: "\r", cls: "" }] : got[i]));
    const now = performance.now();
    if (now - t0 < SLICE_MS / 2) size = Math.min(size * 2, 400);
    else if (now - t0 > SLICE_MS) size = Math.max(size >> 1, 5);
    if (now - began < SLICE_MS || out.length >= lines.length) continue;
    if (opts.onPart && now - reported > PART_MS) {
      opts.onPart(out.slice());
      reported = now;
    }
    await pause();
    began = performance.now();
  }
  return out;
}

type Tokens = (Tok[][] | null)[];

/**
 * Tokens of each text, `null` until its first lines are done. The first texts are coloured at once,
 * later ones 120 ms after the last change (a reply being written). Until then the old tokens stay:
 * `TokenLine` uses a line's tokens only while they still spell that line.
 */
export function useTokenSets(texts: string[], lang: string): Tokens {
  const last = useRef(texts);
  if (last.current !== texts && (last.current.length !== texts.length || last.current.some((t, i) => t !== texts[i]))) last.current = texts;
  const wanted = last.current;
  const [tokens, setTokens] = useState<Tokens>([]);
  const started = useRef(false);
  useEffect(() => {
    const ctrl = new AbortController();
    const run = async () => {
      started.current = true;
      for (let i = 0; i < wanted.length && !ctrl.signal.aborted; i++) {
        const put = (lines: Tok[][]) => {
          if (!ctrl.signal.aborted) setTokens((all) => wanted.map((_, k) => (k !== i ? (all[k] ?? null) : [...lines, ...(all[i]?.slice(lines.length) ?? [])])));
        };
        put(await tokenizeLines(wanted[i]!, lang, { onPart: put, signal: ctrl.signal }));
      }
    };
    const timer = setTimeout(() => void run().catch(() => undefined /* no grammar → plain text */), started.current ? 120 : 0);
    return () => {
      ctrl.abort();
      clearTimeout(timer);
    };
  }, [wanted, lang]);
  return tokens;
}

/** Tokens per line of one text; `null` until there are some (the UI shows plain text first). */
export function useTokens(text: string, lang: string): Tok[][] | null {
  return useTokenSets(
    useMemo(() => [text], [text]),
    lang,
  )[0] ?? null;
}
