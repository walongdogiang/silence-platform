// Mask secrets before anything is written to logs (ported from the Rust Engine, removed in T-035).
import { masked, redactPem } from "./redactPem.js";
import { CODE_MAX, isCode, KEY, redactField, redactNamed, type Before } from "./redactNamed.js";

const NAMES = String.raw`(?:api[_-]?key|secret|token|password|bearer)\s*[:=]\s*`;
/** `password=…` up to the next space. */
const NAMED = new RegExp(String.raw`${NAMES}\S{8,}`, "gi");
const NAMED_HEAD = new RegExp(String.raw`${NAMES}(?=\S{8})`, "gi");
const PATTERNS = [
  // Anthropic (`sk-ant-api03-…`) and OpenRouter keys: the prefix alone is proof.
  /sk-(?:ant-[a-z]+\d+|or-v1)-[A-Za-z0-9_-]{16,}/g,
  // Other keys with dashes (`sk-proj-…`). A capital and a digit are required, so `sk-loading-spinner-large` stays;
  // so does `task-Add-OAuth2-…`, as the key must start a word (or follow a line break written as `\n` in JSON text).
  /(?:(?<![\w-])|(?<=\\[nrt]))sk-(?=[\w-]*[A-Z])(?=[\w-]*\d)[\w-]{20,}/g,
  /sk-[A-Za-z0-9]{16,}/gi,
  /(?:gh[pousr]|github_pat)_[A-Za-z0-9_]{20,}/g,
  /(?:(?<![A-Za-z0-9])|(?<=\\[nrt]))AKIA[0-9A-Z]{16}(?![A-Za-z0-9])/g,
];

/** Before T-314: any word behind "bearer". */
const BEARER_BROAD = /bearer\s+[A-Za-z0-9\-._~+/]+=*/gi;

const QUOTE = String.raw`\\{0,7}["'\x60]`;
const WS = String.raw`(?:\s|\\{1,8}[nrt]){0,99}`;
/** JSON may write `/`, `+` and `=` so. */
const ESCAPED = String.raw`\\{1,8}(?:/|u00(?:2[bBfF]|3[dD]))`;
/** Up to the next space, quote or bracket. The limit: an open repeat of a group overflows the regex stack. */
const CREDENTIAL = String.raw`(?:[\w\-.~+/]|${ESCAPED})(?:[^\s"'\x60\\,;<>(){}[\]…]+|${ESCAPED}){0,999}`;
/** Between `Authorization` and its value; a comma only before a quote, or it is a sentence; `>` ends a tag. */
const GIVES = [
  String.raw`(?:${QUOTE})?${WS}(?:,${WS})?(?:${QUOTE})?value(?:${QUOTE})?${WS}[:=]`,
  String.raw`(?:${QUOTE})?\]?${WS}(?::\s{0,3}(?:string|str)\s{0,3}=|=>|:=|!?={1,3}|:)`,
  String.raw`(?:${QUOTE})?${WS},(?=${WS}${QUOTE})`,
  ">",
].join("|");
/** `["Bearer x"]`, `Some("Bearer x")`, `[]string{"Bearer x"}`, `|` of YAML. */
const OPEN = String.raw`(?:(?:\[\])?\w{0,20}[[({|]${WS})?`;
/**
 * `Authorization: Bearer x`, also as code or JSON has it: `"Authorization": "Bearer x"`, `headers["authorization"] = "Bearer x"`,
 * `set("Authorization", "Bearer x")`, `{"name": "Authorization", "value": "Bearer x"}`, `map[Authorization:[Bearer x]]`.
 */
const HEADER = String.raw`authorization[\w-]{0,20}(?:${GIVES})\*{0,2}${WS}${OPEN}(?:[a-z]?${QUOTE})?`;
const BEARER = new RegExp(String.raw`(${HEADER}(?:bearer\s+(?=bearer\s))?)?bearer\s+(${CREDENTIAL})`, "gi");
const KEY_LENGTH = 16;

/** `password: `, `DB1_PASS = `, `token-2:`: digits only at the end of a part, or it is a key. */
const PART = (sign: string, end: string) => String.raw`(?:[a-z${sign}]|\d{1,3}(?=${end})){0,40}`;
const NAME = new RegExp(String.raw`(?<![\w.-])${PART("_.-", "[_.-]")}(?:${KEY}|bearer)${PART("_-", String.raw`[_\-\s:=]`)}[^\S\r\n]{0,20}(?::=?\s|(?<=\s)=|=[^\S\r\n])`, "i");
/** `password=ab,cd`, `postgres://user:ab,cd@host`: the secret goes on behind a comma. */
const GLUED = new RegExp(String.raw`(?:${KEY}[\w-]{0,40}|bearer)[:=]|[a-z][a-z0-9+.-]{0,20}:(?:\\{0,8}/){2}`, "i");

/** Where the value of a Bearer header (`text` from `at` to `end`) stops, so that what is behind it is still masked. */
function bearerEnd(text: string, at: number, end: number): number {
  // A key may be any text (`my-secret-token-1: 401`): with a digit it is one, unless it stands on a line of its own.
  const isKey = /\d/.test(text.slice(at, end)) && !/[\r\n]\s*$/.test(text.slice(Math.max(0, at - 100), at));
  const name = isKey ? -1 : text.slice(at, end + 100).search(NAME);
  if (name >= 0 && at + name < end) return at + name;
  if (!GLUED.test(text.slice(at, end))) return end;
  const rest = text.slice(end).search(/[\s"'`]|\\{1,8}[nrt]|authorization|bearer\s/i);
  return rest < 0 ? text.length : end + rest;
}

/**
 * What the user chose (T-314): behind `Authorization:` every value goes, anywhere else only what looks like a key. `Use
 * Bearer authentication` is a sentence; a short key, or one of letters only, stays there too.
 * `eatsNames`: as it was until `redactBeforeNames`.
 */
function maskBearer(text: string, eatsNames = false): string {
  let out = "";
  let done = 0;
  BEARER.lastIndex = 0;
  for (let m = BEARER.exec(text); m; m = BEARER.exec(text)) {
    const at = BEARER.lastIndex - m[2]!.length;
    const value = m[2]!.replace(/bearer$/i, ""); // `x|Bearer y`: the next one begins in this one
    if (value && (m[1] || (value.length >= KEY_LENGTH && /\d/.test(value)))) {
      const end = eatsNames ? at + value.length : bearerEnd(text, at, at + value.length);
      if (end > at) {
        out += `${text.slice(done, m.index)}${m[1] ?? ""}[REDACTED]`;
        done = end;
      }
      BEARER.lastIndex = end;
    } else BEARER.lastIndex = at;
  }
  return out + text.slice(done);
}

/** Also `Bearer Basic x`, from code that adds the one to the other. */
const BASIC = new RegExp(String.raw`${HEADER}(?:bearer\s+)?basic(\s+(?:(?:basic|bearer)\s+)?)(${CREDENTIAL})`, "gi");
/** In a run without a space: the next header, a named value or an address. The other maskings need its start. */
const NEXT = new RegExp(String.raw`authorization[\w-]{0,20}(?:${QUOTE})?\s{0,3}[:=>]|(?:basic|bearer)\s|(?:${KEY}[\w-]{0,40}(?:${QUOTE}\]?)?|bearer)\s{0,20}[:=]|[a-z][a-z0-9+.-]{0,20}:(?:\\{0,8}/){2}`, "i");

/** Base64 of `user:password`, and no word: `pwd` may stand in it by chance. The start is enough. `Only` is base64 of `:yr`. */
function isLogin(value: string): boolean {
  if (value.length < 8 || !/^[\w+/-]+={0,2}:?$/.test(value)) return false;
  const login = Buffer.from(value.slice(0, 1024), "base64").toString();
  return login.includes(":") && !/[\p{Cc}\ufffd]/u.test(login);
}

/**
 * `Authorization: Basic x` holds `user:password` in base64 (T-323). Only behind that name, as the user chose: "Basic
 * authentication" is a sentence. In a config the next line is another field (`authorization: basic`, `password: …`), so
 * there only a real login is a value. `Basic` and the space stay, or two runs would become one.
 */
function maskBasic(text: string): string {
  let out = "";
  let done = 0;
  BASIC.lastIndex = 0;
  for (let m = BASIC.exec(text); m; m = BASIC.exec(text)) {
    const end = BASIC.lastIndex;
    const at = end - m[2]!.length;
    let stop = end;
    if (!isLogin(m[2]!)) {
      const next = /[\r\n]/.test(m[1]!) ? 0 : (m[2]! + text.slice(end, end + 100)).search(NEXT);
      if (next >= 0) stop = Math.min(at + next, end);
      if (stop > at && stop < end && /[\w-]/.test(text[stop - 1]!)) stop--; // `DB_PASS:` is a secret, `PASS:` the result of a test
    }
    if (stop > at) {
      out += `${text.slice(done, at)}[REDACTED]`;
      done = stop;
    }
    BASIC.lastIndex = stop;
  }
  return out + text.slice(done);
}

/** Masked before: a copy of a masked text must not change again. */
const MASKED = /^\\{0,7}["'`]?\[REDACTED\]/;

/** The value at the start of `next` is masked already, or code; in JSON text the string or the line may end before the next space. */
function stays(next: string, before: Before): boolean {
  if (MASKED.test(next)) return true;
  const inQuotes = /^(\\{0,7}["'`])([^\s"'`]*)\1/.exec(next);
  if (inQuotes) return isCode(inQuotes[2]!, "quote");
  if (isCode(/^\S*/.exec(next)![0], before)) return true;
  const part = /^(?:(?!\\{1,8}["'`nrt])[^\s"'`])*/.exec(next)![0];
  return part.split("(").length <= part.split(")").length && isCode(part, before); // `hash("…")` ends too early
}

/** `NAMED`, but a value that is code, or masked before, stays; what is behind it is looked at too. */
function maskNamed(text: string): string {
  let out = "";
  let done = 0;
  NAMED_HEAD.lastIndex = 0;
  for (let m = NAMED_HEAD.exec(text); m; m = NAMED_HEAD.exec(text)) {
    const at = NAMED_HEAD.lastIndex;
    if (stays(text.slice(at, at + CODE_MAX + 1), /\w=$/.test(m[0]) ? "tight" : "loose")) continue;
    const rest = text.slice(at).search(/\s/);
    out += `${text.slice(done, m.index)}[REDACTED]`;
    done = rest < 0 ? text.length : at + rest;
    NAMED_HEAD.lastIndex = done;
  }
  return out + text.slice(done);
}

function maskShapes(text: string, keepLines: boolean): string {
  let out = text;
  for (const re of PATTERNS) out = out.replace(re, (m) => masked(m, keepLines));
  return out;
}

/**
 * The masking of the logs before T-293: code after `password:` goes too. Do not change what it masks: chats on disk
 * were written with it (`maskings`), and the phone must not get more than it did.
 * `keepLines`: what is masked keeps its line breaks, so that the text has as many lines as before (a diff, T-280.10).
 */
export function redactBroad(text: string, keepLines = false): string {
  const out = redactPem(text, keepLines); // first: `secret: -----BEGIN …` must not lose its BEGIN line to the next pattern
  return maskShapes(out.replace(NAMED, (m) => masked(m, keepLines)), keepLines).replace(BEARER_BROAD, (m) => masked(m, keepLines));
}

/** Before `maskNamed`, which stops at the first space of a value in quotes. */
const maskQuoted = (text: string) => redactNamed(redactPem(text), true);

/** Behind the headers: in `apiKey="Authorization: Bearer x"` `maskNamed` takes the first word away. */
const maskRest = (text: string) => redactNamed(maskShapes(maskNamed(text), false));

/** For the logs: values that look like a secret go, code around them stays readable. */
export function redact(text: string): string {
  return maskRest(maskBearer(maskBasic(maskQuoted(text))));
}

/** The masking of the logs from T-314 to T-323, without `Authorization: Basic x`. Do not change what it masks. */
export function redactBefore323(text: string): string {
  return maskRest(maskBearer(maskQuoted(text), true));
}

/** From T-323 until the same day (2026-12-25): of `authorization: bearer`, `password: x` it masked `password:`, not `x`. */
export function redactBeforeNames(text: string): string {
  return maskRest(maskBearer(maskBasic(maskQuoted(text)), true));
}

/** The masking of the logs from T-293 to T-314. Like `redactBroad`: chats on disk were written with it. */
export function redactBefore314(text: string): string {
  return redactNamed(maskShapes(maskNamed(maskQuoted(text)), false).replace(BEARER_BROAD, "[REDACTED]"));
}

/** Every masking a chat file may have been written with, the oldest first. */
const ERAS = [redactBroad, redactBefore314, redactBefore323, redactBeforeNames, redact];

/**
 * What a chat file may hold for `text`: masked as in any of the `ERAS`, or in several, one after the other (a fork copies
 * old records). To find a message by its copy: masked files are never written again, so every kind stays.
 */
export function maskings(text: string): string[] {
  const forms = new Set([text]);
  for (const mask of ERAS) for (const form of [...forms]) forms.add(mask(form));
  return [...forms];
}

/** The value of an `Authorization` field: `maskBearer` and `maskBasic` have to see that name. */
function redactHeader(x: unknown): unknown {
  const head = "Authorization:";
  return typeof x === "string" ? redact(head + x).slice(head.length) : redactValue(x);
}

/**
 * Redact every string inside a JSON-like value (keys are kept). A secret may have its name next to it: `{ password: "…" }`,
 * `{ name: "DB_PASSWORD", detail: "…" }` (an environment variable of a repo's config, in the audit).
 */
export function redactValue<T>(v: T): T {
  if (typeof v === "string") return redact(v) as T;
  if (Array.isArray(v)) return v.map(redactValue) as T;
  if (!v || typeof v !== "object") return v;
  const { name } = v as { name?: unknown };
  const field = (k: string, x: unknown) => {
    const of = typeof name === "string" && (k === "detail" || k === "value") ? name : k;
    const mask = /authorization[\w-]{0,20}$/i.test(of) ? redactHeader : redactValue;
    if (typeof x !== "string") return Array.isArray(x) ? x.map(mask) : redactValue(x);
    return redactField(of, x) ?? mask(x);
  };
  return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, field(k, x)])) as T;
}
