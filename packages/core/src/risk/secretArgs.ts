// What looks like a key, token or password in the arguments of a call that leaves this machine: an MCP server, a web page, a tool
// nobody knows (T-379.2). A net with holes: an encoded or cut key goes through. No disk, no waiting: `classify` has to answer at once.
import { hitsIn, isOther, random } from "../jobs/leaks.js";

export interface SecretArg {
  /** Where it is, as a person finds it on the card: `headers.Authorization`, `files[2].content`. Never the value. */
  arg: string;
  kind: string;
}

/** Said when the arguments were not read to the end. */
export const TOO_LONG = "too long to check";
/** The core serves every chat on one thread: 128,000 characters take 12 ms, the worst text found 240 ms. */
const MAX_CHARS = 128_000;
const MAX_CELLS = 5000;
const MAX_DEPTH = 40;
/** JSON in a text counts for so many: the same text is read again for each. */
const TEXT_DEPTH = 12;
/** No name is longer; one that is gets cut, since each value of a list is held against it. */
const NAME_MAX = 200;
/** More than these help nobody to find them. */
const MAX_FOUND = 5;

/** With such a name every value is one, `hunter` too. */
const SURE = /passw(?:or)?d|passphrase|(?:api|private|secret)[\s_-]?key|client[\s_-]?secret/i;
/** Names for other things as well: the value has to look like a key. */
const LIKELY = /(?:access|account)[\s_-]?key|token|secret|credential|authorization|cookie|(?<![a-z])pwd|(?:^|[\s_-])auth(?![a-z])/i;
/** The next page of a list. Every paged call has one, and it opens nothing. */
const PAGING = /(?:page|pagination|next|after|before|prev(?:ious)?|continuation|cursor|sync|delta|start|resume|skip)[\s_-]?(?:page[\s_-]?)?tokens?/i;
const PAGING_BEFORE = new RegExp(`${PAGING.source}\\W{0,12}$`, "i");

/** Stands for a value that is somewhere else, or for none. */
const REFERENCE = /^(?:\$\{.*\}|\$\(.*\)|\{\{.*\}\}|<[^<>]*>|%\w+%|[*•.x]+|\[[^\]]*\]|env:.+|process\.env\..+|op:\/\/.+|(?:string|str|text|number|boolean|null|undefined|none|true|false|required|redacted|hidden)|(?:pass(?:word)?|pwd|pw|secret|token|test|user|postgres|root|admin|guest|foo|bar)\d{0,4})$/i;
/** `your-token-here`: words, and nothing else with them. Slow on a long text (`isSample`). */
const SAMPLE = /^[a-z _.-]*(?:your[-_ ]|example|changeme|placeholder)[a-z _.-]*$/i;
/** `OPENAI_API_KEY`, `$DB_PASS`: the name of a variable. */
const VARIABLE = /^(?:\$[A-Z_][A-Z0-9_]*|[A-Z]+(?:_(?:[A-Z]+|\d{1,2}))+)$/;
const SCHEME = /^(?:bearer|basic|token|api-?key)\s+/i;
const PATH = /^(?:[a-z]:[\\/]|~?\/|\.{1,2}[\\/])/i;

/** `{ name: "API_KEY", value: "…" }`, and how a browser tool fills a field: `{ element: "Password field", text: "…" }`. */
const LABELS = new Set(["name", "key", "label", "element", "field", "header", "variable"]);
/** A longer one is a text. The AI writes it, and `BOX` is slow on a long run of blanks. */
const LABEL_MAX = 100;
const VALUES = new Set(["value", "text"]);
const BOX = /[\s_-]*(?:text\s?)?(?:box|field|input|area)?\W*$/i;

const isSample = (v: string) => v.length <= LABEL_MAX && SAMPLE.test(v);
/** No key is longer; `scan` does not count a run of base64, so a value may have any length. */
const VALUE_MAX = 4000;

/** The last name asked about: a list asks for the same one with each of its values. */
let last: { name: string; how: "sure" | "likely" | null } = { name: "", how: null };
function says(name: string): "sure" | "likely" | null {
  if (name !== last.name) last = { name, how: meaning(name) };
  return last.how;
}
function meaning(name: string): "sure" | "likely" | null {
  if (PAGING.test(name)) return null;
  for (const [re, how] of [[SURE, "sure"], [LIKELY, "likely"]] as const) {
    const m = re.exec(name);
    if (m && !isOther(name.slice(m.index + m[0].length))) return how;
  }
  return null;
}

function namedSecret(name: string, value: string): boolean {
  const how = says(name);
  const v = value.trim().slice(0, VALUE_MAX);
  if (!how || !v || REFERENCE.test(v) || isSample(v) || VARIABLE.test(v)) return false;
  if (how === "sure") return v.length >= 4;
  const bare = v.replace(SCHEME, "");
  if (/pwd/i.test(name) && PATH.test(v)) return false;
  return bare.length >= 8 && !REFERENCE.test(bare) && !isSample(bare) && !VARIABLE.test(bare) && (/cookie/i.test(name) || !/\s/.test(bare)) && random(bare);
}

/** Pictures and files are one run of base64; no key is so long, but one in base64 begins like this. */
const RUN = 16_000;
const KEY_START = "LS0tLS1CRUdJTi";
const withoutFiles = (text: string): string => (text.length <= RUN ? text : text.replace(/[A-Za-z0-9+/=]+/g, (run) => (run.length > RUN && !run.includes(KEY_START) ? " " : run)));

const shapeIn = (text: string): string | undefined => hitsIn(text, true).find((h) => h.kind !== "password or key" || !PAGING_BEFORE.test(text.slice(Math.max(0, h.at - 60), h.at)))?.kind;

class TooLong extends Error {}

/** Places in `args` that hold a secret, five at most; the text of a value is in none of them. */
export function secretArgs(args: unknown): SecretArg[] {
  const found = new Map<string, string>();
  let [chars, cells] = [0, 0];
  const add = (at: string, kind: string) => {
    const arg = at.length > 60 ? `${at.slice(0, 59)}…` : at || "?";
    if (!found.has(arg)) found.set(arg, kind);
  };
  /** The scan of one text; the AI wrote the names too, so they are read like the values. */
  const scan = (text: string): string | undefined => {
    const t = withoutFiles(text);
    chars += t.length;
    if (chars > MAX_CHARS) throw new TooLong();
    return shapeIn(t);
  };
  const step = (at: string, key: string) => {
    const bad = scan(key);
    if (bad) add(`${at}${at && "."}?`, bad);
    const name = !bad && /^[\w .$@-]{1,40}$/.test(key) && !random(key) ? key : "?";
    return `${at}${at && "."}${name}`;
  };
  const walk = (v: unknown, at: string, name: string, depth: number): void => {
    if (found.size >= MAX_FOUND || v === null || v === undefined || typeof v === "boolean") return;
    if (typeof v === "number") {
      if (says(name) === "sure" && namedSecret(name, String(v))) add(at, "password or key");
      return;
    }
    if (++cells > MAX_CELLS || depth > MAX_DEPTH) throw new TooLong();
    if (typeof v === "string") {
      const before = chars;
      const kind = scan(v) ?? (namedSecret(name, v) ? "password or key" : undefined);
      if (kind) return add(at, kind);
      // agy may send the arguments as JSON in a text, and so does a tool that sends requests.
      if (!/^\s*[{["]/.test(v)) return;
      let inner: unknown;
      try {
        inner = JSON.parse(v.trim());
      } catch {
        return;
      }
      chars = before; // the same text again
      return walk(inner, at, "", depth + TEXT_DEPTH);
    }
    if (Array.isArray(v)) {
      // The lines of one key may stand apart.
      const before = chars;
      const lines = v.length > 1 && v.every((x) => typeof x === "string") ? scan(v.join("\n")) : undefined;
      if (lines) return add(at, lines);
      chars = before;
      v.forEach((x, i) => walk(x, `${at}[${i}]`, name, depth + 1));
      return;
    }
    if (typeof v !== "object") return;
    const label = Object.entries(v).flatMap(([k, x]) => (typeof x === "string" && x.length <= LABEL_MAX && LABELS.has(k.toLowerCase()) ? [x.replace(BOX, "")] : [])).find((x) => says(x) !== null);
    for (const [k, x] of Object.entries(v)) walk(x, step(at, k), VALUES.has(k.toLowerCase()) ? (label ?? name) : k.slice(0, NAME_MAX), depth + 1);
  };
  let unread = false;
  try {
    walk(args, "", "", 0);
  } catch (e) {
    if (!(e instanceof TooLong)) throw e;
    unread = true;
  }
  const places = [...found].map(([arg, kind]) => ({ arg, kind }));
  return unread ? [...places.slice(0, MAX_FOUND - 1), { arg: "?", kind: TOO_LONG }] : places.slice(0, MAX_FOUND);
}
