// What the cards of a chat are made of and answered with, read from data nobody has checked.
import type { PermAnswer, Question } from "./manager.js";

/** Questions from a backend call, keeping only well-formed ones (text + at least one labelled option). */
export function toQuestions(raw: unknown): Question[] {
  if (!Array.isArray(raw)) return [];
  const out: Question[] = [];
  for (const q of raw) {
    if (!q || typeof q !== "object") continue;
    const r = q as Record<string, unknown>;
    if (typeof r.question !== "string" || !r.question.trim() || !Array.isArray(r.options)) continue;
    const options = r.options
      .filter((o): o is Record<string, unknown> => !!o && typeof o === "object" && typeof (o as Record<string, unknown>).label === "string")
      .map((o) => ({ label: String(o.label), description: typeof o.description === "string" ? o.description : "", ...(o.recommended === true ? { recommended: true as const } : {}) }));
    if (!options.length) continue;
    out.push({ question: r.question, header: typeof r.header === "string" ? r.header : "", options, multiSelect: r.multiSelect === true });
  }
  return out;
}

/** `session.permission` params -> answer. Legacy `{allow, scope|remember}` still works. */
export function toAnswer(p: Record<string, unknown>): PermAnswer {
  const d = p.decision;
  if (d === "allow_once" || d === "allow_always" || d === "deny" || d === "deny_always") return d;
  if (p.allow !== true) return "deny";
  return p.scope === "workspace" || p.scope === "session" || p.remember === true ? "allow_always" : "allow_once";
}
