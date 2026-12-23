// The highlighter behind `syntax.ts` (T-281). Loaded on first use, so Studio starts without it.
// JavaScript regex engine (no WASM, no eval); each language is its own chunk, fetched when a file needs it.
import { createHighlighterCore, type GrammarState, type HighlighterCore, type LanguageRegistration, type ThemeRegistrationRaw } from "shiki/core";
import { createJavaScriptRegexEngine } from "shiki/engine/javascript";

type Loader = () => Promise<{ default: LanguageRegistration[] }>;

/** `.gitignore` / `.dockerignore` …: comments, `!` negation, globs. */
const ignore: LanguageRegistration = {
  name: "ignore",
  scopeName: "source.ignore",
  repository: {},
  patterns: [
    { name: "comment.line.ignore", match: "^\\s*#.*$" },
    { name: "keyword.control.ignore", match: "^!|\\*\\*|[*?]" },
    { name: "string.regexp.ignore", match: "\\[[^\\]]*\\]" },
    { name: "punctuation.separator.ignore", match: "/" },
  ],
};

/** Every language `syntax.ts → languageFor` can name. */
export const LANGS: Record<string, Loader> = {
  bat: () => import("@shikijs/langs/bat"),
  c: () => import("@shikijs/langs/c"),
  cpp: () => import("@shikijs/langs/cpp"),
  csharp: () => import("@shikijs/langs/csharp"),
  css: () => import("@shikijs/langs/css"),
  dart: () => import("@shikijs/langs/dart"),
  dockerfile: () => import("@shikijs/langs/docker"),
  dotenv: () => import("@shikijs/langs/dotenv"),
  go: () => import("@shikijs/langs/go"),
  graphql: () => import("@shikijs/langs/graphql"),
  html: () => import("@shikijs/langs/html"),
  ignore: async () => ({ default: [ignore] }),
  ini: () => import("@shikijs/langs/ini"),
  java: () => import("@shikijs/langs/java"),
  javascript: () => import("@shikijs/langs/javascript"),
  json: () => import("@shikijs/langs/json"),
  jsonc: () => import("@shikijs/langs/jsonc"),
  jsx: () => import("@shikijs/langs/jsx"),
  kotlin: () => import("@shikijs/langs/kotlin"),
  less: () => import("@shikijs/langs/less"),
  lua: () => import("@shikijs/langs/lua"),
  markdown: () => import("@shikijs/langs/markdown"),
  php: () => import("@shikijs/langs/php"),
  powershell: () => import("@shikijs/langs/powershell"),
  python: () => import("@shikijs/langs/python"),
  r: () => import("@shikijs/langs/r"),
  ruby: () => import("@shikijs/langs/ruby"),
  rust: () => import("@shikijs/langs/rust"),
  scala: () => import("@shikijs/langs/scala"),
  scss: () => import("@shikijs/langs/scss"),
  shell: () => import("@shikijs/langs/shellscript"),
  sql: () => import("@shikijs/langs/sql"),
  svelte: () => import("@shikijs/langs/svelte"),
  swift: () => import("@shikijs/langs/swift"),
  toml: () => import("@shikijs/langs/toml"),
  tsx: () => import("@shikijs/langs/tsx"),
  typescript: () => import("@shikijs/langs/typescript"),
  vue: () => import("@shikijs/langs/vue"),
  xml: () => import("@shikijs/langs/xml"),
  yaml: () => import("@shikijs/langs/yaml"),
};

/**
 * TextMate scopes → class. The colours themselves are CSS (`.tk-*` → `--syn-*`), so the theme only carries
 * a marker colour per class. The more specific scope wins, as in a VS Code theme.
 */
const RULES: [cls: string, scopes: string[]][] = [
  ["tk-comment", ["comment", "punctuation.definition.comment", "markup.quote"]],
  ["tk-string", ["string", "punctuation.definition.string", "constant.character.escape", "markup.inline.raw"]],
  ["tk-regexp", ["string.regexp", "string.regexp punctuation.definition.string"]],
  ["tk-number", ["constant", "constant.other.option", "support.constant", "keyword.other.unit"]],
  [
    "tk-keyword",
    ["keyword", "storage", "variable.language", "keyword.operator.new", "keyword.operator.expression", "keyword.operator.logical.python", "keyword.operator.word", "markup.heading", "entity.name.section", "punctuation.definition.heading"],
  ],
  ["tk-type", ["entity.name.type", "entity.name.class", "entity.name.namespace", "entity.other.inherited-class", "support.type", "support.class", "storage.type.java", "storage.type.cs", "storage.type.numeric", "storage.type.built-in", "storage.type.primitive", "storage.type.string.go", "storage.type.error.go", "fenced_code.block.language"]],
  ["tk-tag", ["entity.name.tag"]],
  [
    "tk-attr",
    [
      "entity.name.function",
      "entity.name.command",
      "support.function",
      "entity.other.attribute-name",
      "support.type.property-name",
      "entity.name.tag.yaml",
      "variable.other.key",
      "keyword.other.definition.ini",
      "markup.underline.link",
      "punctuation.support.type.property-name",
      "punctuation.definition.variable",
      "source.shell variable",
      "source.powershell variable",
      "source.php variable",
      "source.dotenv variable",
    ],
  ],
  ["tk-punct", ["punctuation", "meta.brace", "keyword.operator", "storage.type.function.arrow"]],
  // Code inside a template string is code again, not string.
  ["", ["meta.template.expression", "meta.embedded", "meta.interpolation", "string source"]],
];

const marker = (i: number) => `#0000${(i + 16).toString(16)}`;
const CLASS_OF = new Map(RULES.map(([cls], i) => [marker(i), cls]));
const theme: ThemeRegistrationRaw = {
  name: "silence",
  type: "dark",
  fg: "#ffffff",
  bg: "#000000",
  settings: [{ settings: { foreground: "#ffffff", background: "#000000" } }, ...RULES.map(([, scope], i) => ({ scope, settings: { foreground: marker(i) } }))],
};

let core: Promise<HighlighterCore> | null = null;
const loading = new Map<string, Promise<void>>();

/** The highlighter with `lang` loaded. A failed load is forgotten, so the next file tries again. */
async function ready(lang: string): Promise<HighlighterCore> {
  core ??= createHighlighterCore({ themes: [theme], langs: [], engine: createJavaScriptRegexEngine({ forgiving: true }) });
  const hl = await core;
  let load = loading.get(lang);
  if (!load) {
    load = LANGS[lang]!().then((m) => hl.loadLanguage(...m.default));
    loading.set(lang, load);
    load.catch(() => loading.delete(lang));
  }
  await load;
  return hl;
}

/** Lines longer than this (minified code) stay plain: one such line can take seconds. */
const MAX_LINE = 2000;
/** Per line. Shiki's own 500 ms cuts a line short when it is also the one that builds a big grammar (CSS: ~0.5 s). */
const MAX_LINE_MS = 5000;

export type SliceTokenizer = (slice: string) => { text: string; cls: string }[][];

/**
 * Colours a text slice by slice, in order; each slice carries on where the last one stopped.
 * `embedded`: languages of fenced code inside `lang` (markdown), loaded first.
 */
export async function sliceTokenizer(lang: string, embedded: string[] = []): Promise<SliceTokenizer> {
  await Promise.all(embedded.map(ready));
  const hl = await ready(lang);
  let state: GrammarState | undefined;
  return (slice) => {
    const lines = hl.codeToTokensBase(slice, { lang, theme: "silence", grammarState: state, tokenizeMaxLineLength: MAX_LINE, tokenizeTimeLimit: MAX_LINE_MS });
    state = hl.getLastGrammarState(lines);
    return lines.map((toks) => toks.map((t) => ({ text: t.content, cls: CLASS_OF.get((t.color ?? "").toLowerCase()) ?? "" })));
  };
}
