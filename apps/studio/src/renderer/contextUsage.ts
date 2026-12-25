import type { T } from "./i18n";
import type { ContextRow, ContextUsage } from "./types";

export function fmtTok(n: number): string {
  if (n >= 1_000_000) return `${+(n / 1_000_000).toFixed(1)}M`;
  if (n >= 10_000) return `${Math.round(n / 1000)}K`;
  if (n >= 1000) return `${(n / 1000).toFixed(1)}K`;
  return String(n);
}

const share = (n: number, window: number) => (window > 0 ? Math.min(100, (n / window) * 100) : 0);

export function contextPct(u: ContextUsage | undefined): number {
  return u?.measured ? Math.round(share(u.used, u.window)) : 0;
}

/** Share of one row, e.g. "44.0%"; a row that is there but tiny is not "0%". */
export function rowPct(tokens: number, window: number): string {
  const p = share(tokens, window);
  return p > 0 && p < 0.1 ? "<0.1%" : `${p.toFixed(1)}%`;
}

/** Color of the ring. What the AI keeps free for its own summary is not room left for the chat. */
export function contextLevel(u: ContextUsage | undefined): "ok" | "warn" | "full" {
  if (!u?.measured) return "ok";
  const kept = u.rows.reduce((n, r) => n + (r.kind === "buffer" ? r.tokens : 0), 0);
  const p = share(u.used, u.window - kept);
  return p >= 90 ? "full" : p >= 70 ? "warn" : "ok";
}

export function contextTip(u: ContextUsage | undefined, ai: string, t: T): string {
  if (!u?.measured) return t("ctx.tipNone", { ai });
  return t("ctx.tip", { ai, used: fmtTok(u.used), window: fmtTok(u.window), pct: contextPct(u) });
}

/** Room left before the AI summarizes by itself; undefined when it does not say when that is. */
export function leftBeforeSummary(u: ContextUsage): number | undefined {
  return u.rows.some((r) => r.kind === "buffer") ? u.rows.find((r) => r.kind === "free")?.tokens : undefined;
}

const COLORS: Record<string, string> = {
  messages: "#4a90e2",
  base: "#9aa0a6",
  system_prompt: "#d9a03f",
  system_tools: "#4ccb91",
  mcp_tools: "#e07a4f",
  mcp_instructions: "#c084fc",
  memory_files: "#a67c7c",
  skills: "#a78bfa",
  custom_agents: "#e87979",
};

export function rowColor(r: ContextRow): string {
  if (r.kind === "free") return "var(--surface-3)";
  if (r.kind !== "used") return "var(--border-ui)";
  return COLORS[r.id] ?? "#9aa0a6";
}

/** Known rows have a label; a newer CLI's own row shows as it is named there. */
export function rowLabel(id: string, t: T): string {
  const key = `ctx.row.${id}`;
  const label = t(key as Parameters<T>[0]);
  return label && label !== key ? label : id.replace(/_/g, " ");
}

/** Rows worth a line: what fills the window (largest first), then what is kept and what is free. */
export function windowRows(u: ContextUsage): ContextRow[] {
  const shown = u.rows.filter((r) => r.tokens > 0);
  return [...shown.filter((r) => r.kind === "used").sort((a, b) => b.tokens - a.tokens), ...shown.filter((r) => r.kind === "buffer"), ...shown.filter((r) => r.kind === "free")];
}
