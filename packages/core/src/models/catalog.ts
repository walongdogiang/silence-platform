// `models.list` (T-034): the model picker's list, as the CLI gives it. The shape is the Studio's `ModelInfo`.
// Claude's rows: `backends/claude/models.ts`.
import type { BackendModel } from "../backends/types.js";

export interface CatalogModel {
  id: string;
  label: string;
  tier: string;
  context_window: number;
  tools: boolean;
  vision: boolean;
  efforts: string[];
  default_effort: string;
  provider: string;
  provider_label: string;
  /** `cli`: the id is passed to the CLI as is (T-132). */
  provider_kind: "claude_cli" | "cli";
  available: boolean;
  /** The CLI's own default model (T-132). */
  is_default?: boolean;
}

/** The rows of an AI without a `Backend.catalog`: the CLI's own ids, efforts and default (T-132). `label` = the AI's name. */
export function catalog(models: readonly BackendModel[], cli: string, label: string): CatalogModel[] {
  return models.map((m) => ({
    id: m.id,
    label: m.label || m.id,
    tier: "",
    context_window: 0,
    tools: true,
    vision: m.vision !== false,
    efforts: m.efforts ?? [],
    default_effort: m.defaultEffort ?? "",
    provider: cli,
    provider_label: label,
    provider_kind: "cli",
    available: true,
    ...(m.isDefault ? { is_default: true } : {}),
  }));
}
