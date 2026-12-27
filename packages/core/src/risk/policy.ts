// Built-in risk policy, loaded from packages/core/policy/default_policy.yaml. Started as a copy of the
// Rust Engine's file; since the permission modes step the TS copy evolves on its own (Rust is frozen).
import { readFileSync } from "node:fs";
import { parse as parseYaml } from "yaml";

export type Tier = "auto" | "logged" | "ask" | "block";
export const TIER_ORDER: Record<Tier, number> = { auto: 0, logged: 1, ask: 2, block: 3 };

export interface CodeInfo {
  tier: Tier;
  title: string;
  detail: string;
  hint: string;
}

export interface CommandRule {
  match: string[];
  code: string;
  flags_any?: string[];
}

export interface Policy {
  codes: Record<string, CodeInfo>;
  aliases: Record<string, string>;
  commands: CommandRule[];
  exec_sinks: string[];
  downloaders: string[];
  interpreters: string[];
  inline_flags: string[];
  encoded_flags: string[];
  upload_flags: string[];
  secret_patterns: string[];
  policy_files: string[];
  never_remember: string[];
  taint_codes: string[];
  subcommand_programs: string[];
  /** Refused outright in Manual / Accept edits / Auto. */
  hard_block: string[];
  /** Bypass: still asked, with a countdown that ends in a refusal. */
  bypass_countdown: string[];
  /** Bypass: still asked. */
  bypass_ask: string[];
  /** The only shell codes Ask mode runs. */
  read_only_shell: string[];
  /** Codes of a command run without asking that may have changed nothing (T-367.5): audit only, any other stops the AI. */
  unasked_unsure: string[];
  /** Away job (T-280.3): refused with the reason. Every code is in exactly one of `hard_block`, `away_deny`, `away_allow`. */
  away_deny: string[];
  /** Away job: runs by itself, the sandbox holds it. */
  away_allow: string[];
}

/** URL of the policy file; resolves from both `src/risk` and `dist/risk`. */
export const POLICY_URL = new URL("../../policy/default_policy.yaml", import.meta.url);
export const CORPUS_URL = new URL("../../policy/corpus.yaml", import.meta.url);

let cached: Policy | null = null;

export function policy(): Policy {
  if (!cached) cached = loadPolicy(readFileSync(POLICY_URL, "utf8"));
  return cached;
}

export function loadPolicy(text: string): Policy {
  const p = parseYaml(text) as Policy;
  for (const key of ["codes", "aliases", "commands"] as const) {
    if (!p?.[key]) throw new Error(`risk policy is missing \`${key}\``);
  }
  // YAML 1.2 reads bare `true`, `null`, numbers as non-strings (`match: [true]` is the `true`
  // program). The Rust loader types them as strings; do the same so every rule can match.
  const str = (xs: unknown[] | undefined) => (xs ?? []).map((x) => String(x));
  for (const r of p.commands) {
    r.match = str(r.match);
    if (r.flags_any) r.flags_any = str(r.flags_any);
  }
  for (const key of ["exec_sinks", "downloaders", "interpreters", "inline_flags", "encoded_flags", "upload_flags", "secret_patterns", "policy_files", "never_remember", "taint_codes", "subcommand_programs", "hard_block", "bypass_countdown", "bypass_ask", "read_only_shell", "unasked_unsure", "away_deny", "away_allow"] as const) {
    p[key] = str(p[key]);
  }
  p.aliases = Object.fromEntries(Object.entries(p.aliases).map(([k, v]) => [String(k), String(v)]));
  return p;
}

export function tierOf(code: string): Tier {
  return policy().codes[code]?.tier ?? "ask";
}
