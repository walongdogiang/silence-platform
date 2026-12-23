// Mask PEM private keys (T-275). The body has many lines, may be cut at either end, and may carry line numbers,
// diff signs or string quotes, so it is walked from its BEGIN / END line instead of matched by one regex: linear
// time, and a BEGIN line with no key material next to it (docs, code) stays readable.

/** Any BEGIN / END line (`----` with spaces: ssh.com keys), or a block that is masked already. */
const MARKER = /-{4,5} ?(BEGIN|END) ([A-Z0-9][A-Z0-9 ]{0,60}?) ?-{4,5}|\[REDACTED\]/g;
/** One base64 character; JSON writers may escape `/`, `+` and `=`. */
const B64 = String.raw`(?:[A-Za-z0-9+/=]|\\{1,4}(?:/|u00(?:2[bBfF]|3[dD])))`;
/** (Half of) a line break, real or written as `\n` in JSON text. Only one way to match `\r\n`: it is repeated below. */
const BREAK = String.raw`(?:[\r\n]|\\{1,4}[nr])`;
const QUOTE = String.raw`\\{0,4}["'\x60]`;
/** What a tool or a source file puts before a line: `   12→`, `+`, `> `, `"`. */
const SIGNS = String.raw`(?:[ \t>+|#*-]|\\{1,4}t|${QUOTE}){0,40}`;
const PREFIX = String.raw`${SIGNS}(?:\d{1,7}(?:[ \t]*[→|:]|[ \t]|\\{1,4}t)${SIGNS})?`;
/** …and after it: `" +`, `',`, ` \`. */
const SUFFIX = String.raw`(?:[ \t,;+)\\]|${QUOTE}){0,20}`;
const CUT = String.raw`(?:…|\.\.\.)?$`;

/** Every repeat has a limit (longer = more steps of the walk): an open one overflows the regex stack on a line of megabytes. */
const CHUNK = 4096;

/** Not from the `n` of a `\\n` in JSON text. */
const RUN = new RegExp(`(?<!\\\\)${B64}{1,${CHUNK}}`, "g");
/** The next line, when it is nothing but base64 (a quote ends it when the text is JSON). */
const LINE = new RegExp(`${SUFFIX}(?:[ \\t]{0,99}${BREAK}){1,99}${PREFIX}(${B64}{1,${CHUNK}})(?=${SUFFIX}(?:${BREAK}|${QUOTE}|${CUT}))`, "y");
/** More pieces of the same line: line breaks that became spaces. */
const SAME_LINE = new RegExp(`(?:[ \\t]|${B64}){0,${CHUNK}}`, "y");
/** The line that ends at the end of the text (a slice up to the END line or to the body found so far). */
const LAST_LINE = new RegExp(`(?:^…?|${BREAK}|${QUOTE}…?)${PREFIX}(${B64}{1,${CHUNK}})${SUFFIX}(?:[ \\t]{0,99}${BREAK}){1,99}${PREFIX}$`, "d");

/** How far apart two pieces of one key may be: PEM or PGP headers, a note such as `[2 lines hidden]`. */
const GAP = 400;
/** What stands before a public key of SSH, a fingerprint or a lockfile hash. */
const PUBLIC = /(?:(?:ssh|ecdsa|sk)-[\w@.-]+[ \t]+|sha\d{3}[:-])$/i;

/**
 * Long and mixed enough to be key material whatever stands around it (file name of `grep`, colour codes, time),
 * and not made of words, as `createKeyFromPemString2` and `/home/Me/projects/app` are.
 */
function isStrong(text: string, start: number, run: string): boolean {
  if (run.length < 20 || !/[A-Z]/.test(run) || !/[a-z]/.test(run)) return false;
  if (run.replace(/[a-z]{4,}/g, "").length * 2 <= run.length) return false;
  return !PUBLIC.test(text.slice(Math.max(0, start - 80), start));
}

/** Looks like a piece of a key, not a word, when it has a line for itself. */
const isPiece = (s: string) => s.length >= 8 && !/^(?:[A-Z]?[a-z]+|[A-Z]+|\d+)$/.test(s);

/** End of the key body that starts at `from`; `from` itself when there is none. */
function bodyEnd(text: string, from: number, limit: number): number {
  let end = from;
  for (;;) {
    LINE.lastIndex = end;
    const line = LINE.exec(text);
    if (line && LINE.lastIndex <= limit && (isPiece(line[1]!) || (end > from && LINE.lastIndex >= text.length - 3))) {
      end = LINE.lastIndex;
      continue;
    }
    let next = -1;
    RUN.lastIndex = end;
    for (let m = RUN.exec(text); m && m.index < limit && m.index - end <= GAP; m = RUN.exec(text)) {
      if (!isStrong(text, m.index, m[0])) continue;
      SAME_LINE.lastIndex = RUN.lastIndex;
      SAME_LINE.exec(text);
      next = Math.max(RUN.lastIndex, SAME_LINE.lastIndex);
      break;
    }
    if (next < 0) return end;
    end = next;
  }
}

/** Start of the key body that ends just before the END line at `to`; -1 when there is none. */
function bodyStart(text: string, from: number, to: number): number {
  let start = -1;
  let last = from;
  RUN.lastIndex = from;
  for (let m = RUN.exec(text); m && m.index < to; m = RUN.exec(text)) {
    if (!isStrong(text, m.index, m[0])) continue;
    if (start < 0 || m.index - last > GAP) start = m.index;
    last = RUN.lastIndex;
  }
  if (start < 0 || to - last > GAP) start = -1;
  // Then line by line: a short body, or the cut first line.
  for (let n = 0; n < 500; n++) {
    const at = start < 0 ? to : start;
    const base = Math.max(from, at - GAP);
    const line = LAST_LINE.exec(text.slice(base, at));
    if (!line || (line.index === 0 && base > from)) return start;
    const first = base + line.index === 0 && start >= 0;
    if (!first && !isPiece(line[1]!)) return start;
    start = base + line.indices![1]![0];
  }
  return start;
}

/** What stands in the place of a secret. */
export const masked = (secret: string, keepLines: boolean): string => (keepLines && /[\r\n]/.test(secret) ? secret.replace(/[^\r\n]+/g, "[REDACTED]") : "[REDACTED]");

export function redactPem(text: string, keepLines = false): string {
  if (!text.includes("PRIVATE KEY")) return text;
  const marks = [...text.matchAll(MARKER)].map((m) => ({ at: m.index, end: m.index + m[0].length, kind: m[2]?.includes("PRIVATE KEY") ? m[1] : undefined }));
  let out = "";
  let done = 0;
  const mask = (start: number, end: number) => {
    out += text.slice(done, start) + masked(text.slice(start, end), keepLines);
    done = end;
  };
  for (let i = 0; i < marks.length; i++) {
    const m = marks[i]!;
    const next = marks[i + 1];
    if (m.kind === "BEGIN") {
      const end = bodyEnd(text, m.end, next?.at ?? text.length);
      if (next?.kind === "END") {
        i++;
        if (end > m.end || bodyStart(text, m.end, next.at) >= 0) mask(m.at, next.end);
      } else if (end > m.end) mask(m.at, end);
    } else if (m.kind === "END") {
      const start = bodyStart(text, marks[i - 1]?.end ?? 0, m.at); // the BEGIN line was cut off
      if (start >= 0) mask(start, m.end);
    }
  }
  return out + text.slice(done);
}
