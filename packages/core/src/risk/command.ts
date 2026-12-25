// Conservative shell command splitter for risk classification (PowerShell + POSIX subset).
// Ported from the Rust Engine (removed in T-035). It never tries to fully understand a shell: it splits a
// command line into segments (`|`, `;`, `&&`, `||`, `&`, newline, `(`, `)`, `{`, `}`), keeps quoted
// text together and flags constructs it cannot see through (`$(…)`, backtick subshells, process
// substitution). Anything flagged is classified at least `ask` by the caller. A PowerShell property read
// glued to a closing paren (`(…).Lines`) is dropped, not taken for a program (T-246).

export interface Segment {
  /** Words with surrounding quotes removed. `tokens[0]` is the program (if any). */
  tokens: string[];
  /** stdin of this segment is the stdout of the previous one (`a | b`). */
  piped: boolean;
  /** It runs only when the previous one succeeded (`a && b`), or is a part of it (`a (b)`). */
  and?: true;
  /** The words as typed, with their quotes. */
  raw: string[];
  /** A `(` ends it: right after its last word (`$x.Delete()`), or as an argument of its own (`gc (…)`). */
  paren?: "glued" | "apart";
  /** The property read from what it gives (`(…).Lines` → `.Lines`). */
  read?: string;
  /** A `{` ends it (`gc -Path {…}`). */
  block?: true;
  /** A `}` follows it: what comes after may get more than it gives (`% { a; b } | c`). */
  closes?: true;
}

export interface Parsed {
  segments: Segment[];
  /** `$(…)`, backtick subshell, `<(…)`/`>(…)`, or unbalanced quotes. */
  dynamic: boolean;
  /** Targets of `>`/`>>` (and `2>`), except null devices. */
  redirects: string[];
  /** For each of `redirects`, the index of the segment it stands in (one past the last when nothing follows). */
  redirectAt: number[];
  /** Unquoted parentheses, each with the index of the segment that follows it. */
  parens: Array<{ at: number; open: boolean }>;
  /** Words with a backslash outside quotes → the word as Git Bash reads it, without that backslash (`.e\nv` → `.env`, T-285). */
  unescaped: Map<string, string>;
}

const isDigit = (c: string | undefined) => c !== undefined && c >= "0" && c <= "9";

/**
 * What may follow a `)` as a property read: `.Lines`, `.LastWriteTime.Year`, glued to the paren and ending the
 * expression (end of line, or a pipe, `;`, `&`, `)`, `}`, `>`). A call (`.Delete()`), an index (`[0]`), a variable name
 * (`.$x`) or more words (`.Length -gt 0`) do not match, so they stay a word of their own that the classifier asks about
 * (T-246). Bash and cmd.exe reject a word glued to `)` as a syntax error, so nothing runs there; PowerShell reads it as a member.
 */
const PROPERTY_READ = /^(?:\.[A-Za-z_][A-Za-z0-9_]*)+(?=[ \t\r]*(?:$|[|;&)}>\n]))/;

export function parse(cmd: string): Parsed {
  const p: Parsed = { segments: [], dynamic: false, redirects: [], redirectAt: [], parens: [], unescaped: new Map() };
  let cur: string[] = [];
  let raw: string[] = [];
  /** Where the current word starts in `chars`. */
  let from = 0;
  let word = "";
  let hasWord = false;
  /** Where in `word` the backslashes outside quotes are; the second of two is escaped itself. */
  let escapes: number[] = [];
  let pipedNext = false;
  let andNext = false;
  let pendingRedirect = false;
  const chars = Array.from(cmd);
  let single = false;
  let double = false;
  let i = 0;

  const endWord = () => {
    if (!hasWord) return;
    if (escapes.length) {
      const at = new Set(escapes);
      p.unescaped.set(word, [...Array(word.length).keys()].filter((k) => !at.has(k)).map((k) => word[k]).join(""));
      escapes = [];
    }
    if (pendingRedirect) {
      if (!isNullDevice(word)) {
        p.redirects.push(word);
        p.redirectAt.push(p.segments.length);
      }
      word = "";
      pendingRedirect = false;
    } else {
      cur.push(word);
      raw.push(chars.slice(from, i).join(""));
      word = "";
    }
    hasWord = false;
  };
  const endSegment = () => {
    // `a | (b)`, `a |& b`, `a |` with `b` on the next line: `b` still reads the pipe.
    if (cur.length) {
      p.segments.push({ tokens: cur, piped: pipedNext, ...(andNext ? { and: true as const } : {}), raw });
      pipedNext = false;
      andNext = false;
    }
    cur = [];
    raw = [];
  };

  while (i < chars.length) {
    const c = chars[i]!;
    const next = chars[i + 1];
    if (!hasWord) from = i;
    if (single) {
      if (c === "'") single = false;
      else word += c;
      i++;
      continue;
    }
    if (double) {
      if (c === '"') double = false;
      else if (c === "$" && next === "(") {
        p.dynamic = true;
        word += c;
      } else if (c === "`") {
        // PowerShell escapes inside double quotes (`n, `t, `", ``) are harmless;
        // anything else may be a POSIX command substitution.
        if (next !== undefined && "ntr0\"'`$".includes(next)) {
          word += c + next;
          i += 2;
          continue;
        }
        p.dynamic = true;
        word += c;
      } else word += c;
      i++;
      continue;
    }
    // `${NAME}` / `${env:NAME}` is one word, not a block: keep it whole so the path after it is seen (T-235).
    if (c === "{" && hasWord && word.endsWith("$")) {
      const end = chars.indexOf("}", i);
      if (end !== -1 && !chars.slice(i, end).includes("\n")) {
        word += chars.slice(i, end + 1).join("");
        i = end + 1;
        continue;
      }
    }
    // `node --ev{al=x,al=y}`: bash makes several options of it (T-289).
    if (c === "{" && hasWord && word.startsWith("-")) p.dynamic = true;
    switch (c) {
      case "'":
        single = true;
        hasWord = true;
        break;
      case '"':
        double = true;
        hasWord = true;
        break;
      case "`":
        p.dynamic = true;
        word += c;
        hasWord = true;
        break;
      case "$":
        if (next === "(") p.dynamic = true;
        word += c;
        hasWord = true;
        break;
      case " ":
      case "\t":
      case "\r":
        endWord();
        break;
      case ")":
        endWord();
        endSegment();
        p.parens.push({ at: p.segments.length, open: false });
        if (next === ".") {
          const read = PROPERTY_READ.exec(chars.slice(i + 1).join(""));
          if (read) {
            i += Array.from(read[0]).length;
            const last = p.segments.at(-1);
            if (last) last.read = (last.read ?? "") + read[0];
          }
        }
        break;
      case "(": {
        // `a && b $(c)`: `c` runs with `b`.
        const glued = hasWord;
        endWord();
        if (cur.length) {
          endSegment();
          p.segments.at(-1)!.paren = glued ? "glued" : "apart";
          andNext = true;
        }
        p.parens.push({ at: p.segments.length, open: true });
        break;
      }
      case "\n":
      case ";":
      case "{":
      case "}":
        endWord();
        if (c === "{" && cur.length) {
          endSegment();
          p.segments.at(-1)!.block = true;
        } else endSegment();
        if (c === "}" && p.segments.length) p.segments.at(-1)!.closes = true;
        // `a &&` with `b` on the next line still belongs together.
        if (c === ";") andNext = false;
        break;
      case "|":
        endWord();
        endSegment();
        if (next === "|") i++;
        else pipedNext = true;
        break;
      case "&":
        // `2>&1` / `>&2` are stream merges, not separators.
        if (word.endsWith(">")) {
          word += c;
          hasWord = true;
        } else {
          endWord();
          endSegment();
          andNext = next === "&";
          if (next === "&") i++;
        }
        break;
      case "<":
      case ">": {
        if (next === "(") {
          p.dynamic = true;
          i++;
          break;
        }
        if (c === "<") {
          word += c;
          hasWord = true;
          break;
        }
        // `2>`, `>>`, `>` start a redirect; `2>&1` is handled here.
        const streamPrefix = Array.from(word).every((ch) => isDigit(ch) || ch === "*");
        if (hasWord && !streamPrefix) endWord();
        else {
          word = "";
          hasWord = false;
        }
        if (next === ">") i++;
        if (chars[i + 1] === "&") {
          // `>&1`: merge, consume the stream number.
          i += 2;
          while (isDigit(chars[i + 1])) i++;
        } else pendingRedirect = true;
        break;
      }
      default:
        if (c === "\\" && escapes.at(-1) !== word.length - 1) escapes.push(word.length);
        word += c;
        hasWord = true;
    }
    i++;
  }
  if (single || double) p.dynamic = true;
  endWord();
  endSegment();
  return p;
}

function isNullDevice(w: string): boolean {
  return ["$null", "/dev/null", "nul", "null"].includes(w.toLowerCase());
}

/** Canonical program name: basename, lowercase, no Windows extension. */
export function programName(tok: string): string {
  const parts = tok.split(/[/\\]/);
  const base = (parts[parts.length - 1] ?? tok).toLowerCase();
  for (const ext of [".exe", ".cmd", ".bat", ".com", ".ps1"]) {
    if (base.endsWith(ext)) return base.slice(0, -ext.length);
  }
  return base;
}
