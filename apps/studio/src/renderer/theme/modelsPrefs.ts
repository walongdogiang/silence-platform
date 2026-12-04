// Display names and picker rows for the model list (`models.list`). The per-model on/off switches
// went with Settings → Models (T-034): the picker shows the list Claude reports.

const KNOWN_NAMES: Record<string, string> = {
  "claude-haiku": "Claude Haiku 5.5",
  "claude-sonnet": "Claude Sonnet 5.5",
  "claude-opus": "Claude Opus 5.5",
  "north-mini-code": "North Mini Code",
  "nemotron-3-ultra": "Nemotron 3 Ultra",
  "xing4-29b": "Xing4.0 29B A4B",
};

function humanizeSlug(id: string) {
  const raw = id.includes("/") ? id.slice(id.lastIndexOf("/") + 1) : id;
  return raw.replace(/[-_]+/g, " ").replace(/\b([a-z])/g, (c) => c.toUpperCase());
}

function looksLikeName(s: string, id: string) {
  return Boolean(s) && s !== id && !s.includes("/");
}

export function modelName(m: { id: string; label?: string; api_model?: string }) {
  const given = m.label?.trim() ?? "";
  if (looksLikeName(given, m.id)) return given;
  if (KNOWN_NAMES[m.id]) return KNOWN_NAMES[m.id];
  const slug = m.api_model?.trim() || given || m.id;
  return humanizeSlug(slug);
}

/**
 * Rows for the model picker: only models that can run now (a source without a key or without the
 * CLI is hidden; the selected model always stays so the check mark never vanishes). `dupes` holds
 * the ids whose display name appears more than once (same model from two sources), the only rows
 * that need a source suffix to tell them apart.
 */
export function pickerRows<T extends { id: string; label?: string; api_model?: string; available?: boolean }>(
  models: T[],
  selectedId: string,
): { rows: T[]; dupes: Set<string> } {
  const rows = models.filter((m) => m.available !== false || m.id === selectedId);
  const count = new Map<string, number>();
  for (const m of rows) count.set(modelName(m), (count.get(modelName(m)) ?? 0) + 1);
  return { rows, dupes: new Set(rows.filter((m) => (count.get(modelName(m)) ?? 0) > 1).map((m) => m.id)) };
}

/** Display name only. The tier (`fast`/`mid`/`strong`/`free`) is Auto's routing hint, not shown. */
export function modelTitle(m: { id: string; label?: string; api_model?: string; tier?: string }) {
  return modelName(m);
}
