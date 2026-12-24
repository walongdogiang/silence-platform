// Mask secrets before anything is written to logs (ported from the Rust Engine, removed in T-035).
import { masked, redactPem } from "./redactPem.js";
import { CODE_MAX, isCode, redactField, redactNamed, type Before } from "./redactNamed.js";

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
  /bearer\s+[A-Za-z0-9\-._~+/]+=*/gi,
];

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
  return maskShapes(out.replace(NAMED, (m) => masked(m, keepLines)), keepLines);
}

/** For the logs: values that look like a secret go, code around them stays readable. */
export function redact(text: string): string {
  const quoted = redactNamed(redactPem(text), true); // before `maskNamed`, which stops at the first space of a value in quotes
  return redactNamed(maskShapes(maskNamed(quoted), false));
}

/**
 * What a chat file may hold for `text`: masked as before T-293, as today, or both (a fork copies old records). To find
 * a message by its copy: masked files are never written again, so both kinds stay.
 */
export function maskings(text: string): string[] {
  const broad = redactBroad(text);
  return [text, broad, redact(text), redact(broad)];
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
    if (typeof x !== "string") return redactValue(x);
    const of = typeof name === "string" && (k === "detail" || k === "value") ? name : k;
    return redactField(of, x) ?? redact(x);
  };
  return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, field(k, x)])) as T;
}
