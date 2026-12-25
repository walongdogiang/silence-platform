// `models.list` (T-034): the model picker's list, from the core instead of the Rust Engine's
// `config/models.yaml`. Claude's own list (`Query.supportedModels()` of a running session) when one is
// known, a fixed list of Claude's aliases otherwise. The shape is the Studio's `ModelInfo`.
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
  /** `cli`: a model of Codex or agy (T-132), id passed to that CLI as is. */
  provider_kind: "claude_cli" | "cli";
  available: boolean;
  /** The CLI's own default model (T-132). */
  is_default?: boolean;
}

/** Display name of a CLI id. */
export const CLI_LABEL: Record<string, string> = { claude: "Claude", codex: "Codex", agy: "agy" };

const EFFORTS = ["low", "medium", "high", "xhigh", "max"];
const ALIAS = /^(opus|sonnet|haiku|fable)$/;
const TIER: Record<string, string> = { haiku: "fast", sonnet: "mid", opus: "strong", fable: "strong" };

/** Used until a Claude session reports its own list. */
export const FALLBACK_MODELS: BackendModel[] = [
  { id: "opus", label: "Claude Opus" },
  { id: "sonnet", label: "Claude Sonnet" },
  { id: "haiku", label: "Claude Haiku" },
  { id: "fable", label: "Claude Fable" },
];

/**
 * Studio id of one Claude model: aliases keep the id the picker saved before T-034 (`claude-opus@cli`,
 * mapped back to the alias in main), anything else (`default`, `sonnet[1m]`, a full id) is passed as is.
 */
export function studioId(model: string): string {
  return ALIAS.test(model) ? `claude-${model}@cli` : model;
}

/** `default` is left out: the picker's first row ("Default") already means Claude Code's default model. */
export function catalog(models: BackendModel[], cli = "claude"): CatalogModel[] {
  if (cli !== "claude") return models.map((m) => cliModel(m, cli));
  return models.filter((m) => m.id !== "default").map((m) => {
    const base = m.id.replace(/\[.*\]$/, "");
    return {
      id: studioId(m.id),
      label: m.label || m.id,
      tier: TIER[base] ?? "",
      context_window: 0,
      tools: true,
      vision: true,
      efforts: EFFORTS,
      default_effort: "medium",
      provider: "claude-cli",
      provider_label: "Claude",
      provider_kind: "claude_cli",
      available: true,
    };
  });
}

/** A Codex / agy model (T-132): the CLI's own id, efforts and default. */
function cliModel(m: BackendModel, cli: string): CatalogModel {
  return {
    id: m.id,
    label: m.label || m.id,
    tier: "",
    context_window: 0,
    tools: true,
    vision: m.vision !== false,
    efforts: m.efforts ?? [],
    default_effort: m.defaultEffort ?? "",
    provider: cli,
    provider_label: CLI_LABEL[cli] ?? cli,
    provider_kind: "cli",
    available: true,
    ...(m.isDefault ? { is_default: true } : {}),
  };
}
