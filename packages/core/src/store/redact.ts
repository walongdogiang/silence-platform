// Mask secrets before anything is written to logs (ported from the Rust Engine, removed in T-035).
import { masked, redactPem } from "./redactPem.js";

const PATTERNS = [
  /(api[_-]?key|secret|token|password|bearer)\s*[:=]\s*\S{8,}/gi,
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

/** `keepLines`: what is masked keeps its line breaks, so that the text has as many lines as before (a diff, T-280.10). */
export function redact(text: string, keepLines = false): string {
  let out = redactPem(text, keepLines); // first: `secret: -----BEGIN …` must not lose its BEGIN line to the first pattern
  for (const re of PATTERNS) out = out.replace(re, (m) => masked(m, keepLines));
  return out;
}

/** Redact every string inside a JSON-like value (keys are kept). */
export function redactValue<T>(v: T): T {
  if (typeof v === "string") return redact(v) as T;
  if (Array.isArray(v)) return v.map(redactValue) as T;
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, redactValue(x)])) as T;
  return v;
}
