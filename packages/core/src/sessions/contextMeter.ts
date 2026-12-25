// How full each AI's session in a chat is (T-343): numbers the CLIs report, kept per CLI in `chat.jsonl`.
// Codex and agy report only a total; what their own prompt and tools take is worked out from the first call
// of the session, where the user's message is the only other thing sent.
import type { ContextRow } from "../backends/types.js";
import type { ChatRecord } from "../store/chatLog.js";

export interface Measured {
  turn: number;
  used: number;
  window: number;
  model: string;
  /** Tokens of the CLI's own prompt and tools (Codex, agy). */
  base?: number;
  rows?: ContextRow[];
}

const IMAGE_TOKENS = 1500;

/** Rough token count: ~4 plain characters a token, ~2 for letters with marks (Vietnamese) and other scripts. */
export function estTokens(text: string, images = 0): number {
  let wide = 0;
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) > 127) wide++;
  return Math.ceil((text.length - wide) / 4 + wide / 2) + images * IMAGE_TOKENS;
}

/** The categories of a measurement; [] when only its total is known. */
export function rowsOf(m: Measured): ContextRow[] {
  if (m.rows) return m.rows;
  if (m.base === undefined) return [];
  const base = Math.min(m.base, m.used);
  return [
    { id: "base", kind: "used", tokens: base, approx: true },
    { id: "messages", kind: "used", tokens: m.used - base, approx: true },
    { id: "free_space", kind: "free", tokens: Math.max(0, m.window - m.used) },
  ];
}

/** The last measurement of each CLI that is still about its current session. */
export function latestContexts(records: ChatRecord[]): Map<string, Measured> {
  const out = new Map<string, Measured>();
  const bases = new Map<string, number>();
  for (const r of records) {
    if (r.type === "link") {
      out.delete(r.cli);
      bases.delete(r.cli);
    } else if (r.type === "compact") out.delete(r.cli);
    else if (r.type === "context") {
      const { turn, used, window, model, rows } = r;
      // A session resumed in a new process does not see its first call again.
      const base = r.base ?? bases.get(r.cli);
      if (base !== undefined) bases.set(r.cli, base);
      out.set(r.cli, { turn, used, window, model, ...(base !== undefined ? { base } : {}), ...(rows ? { rows } : {}) });
    }
  }
  return out;
}
