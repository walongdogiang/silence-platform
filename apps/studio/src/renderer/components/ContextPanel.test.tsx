import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { CliId, ContextUsage } from "../types";
import { ContextPanel } from "./ContextPanel";

const claude: ContextUsage = {
  cli: "claude", current: true, turn: 3, used: 246_900, window: 400_000, model: "opus", measured: true,
  rows: [
    { id: "messages", kind: "used", tokens: 175_900 },
    { id: "memory_files", kind: "used", tokens: 71_000, items: [{ name: "AGENTS.md", tokens: 71_000 }] },
    { id: "autocompact_buffer", kind: "buffer", tokens: 33_000 },
    { id: "free_space", kind: "free", tokens: 120_100 },
    { id: "mcp_tools_deferred", kind: "deferred", tokens: 106_700 },
  ],
};
const codex: ContextUsage = {
  cli: "codex", current: false, turn: 2, used: 15_400, window: 258_400, model: "gpt", measured: true,
  rows: [{ id: "base", kind: "used", tokens: 11_000, approx: true }, { id: "messages", kind: "used", tokens: 4_400, approx: true }, { id: "free_space", kind: "free", tokens: 243_000 }],
};
const text = (ais: ContextUsage[], cli: CliId = "claude") => renderToStaticMarkup(<ContextPanel ais={ais} cli={cli} />).replace(/<[^>]+>/g, "|").replace(/\|+/g, "|");

describe("ContextPanel", () => {
  it("shows each AI by itself, the picked one open, and no sum", () => {
    const out = text([claude, codex]);
    expect(out).toContain("|Claude|62%|247K / 400K|");
    expect(out).toContain("|Codex|6%|as of turn 2|15K / 258K|");
    expect(out).toContain("|Messages|176K|44.0%|");
    expect(out).toContain("About 120K left before Claude summarizes older messages by itself.");
    expect(out).toContain("|Loaded only when needed, not counted|MCP tools|107K|—|");
    expect(out).not.toContain("Prompt and tools of the AI");
    expect(out).not.toContain("70%");
  });

  it("says how long the cache still lives, or what was read from it when the AI does not say (T-387)", () => {
    const cache = { at: Date.now(), ttl_ms: 3_600_000, read: 75, total: 100, model: "opus" };
    expect(text([{ ...claude, cache }])).toContain("Cache: about 60 min left.");
    expect(text([{ ...claude, cache: { ...cache, at: 0, total: 208_000 } }])).toContain("Cache: gone. The next message reads this chat again (208K tokens).");
    expect(text([{ ...codex, cache: { ...cache, ttl_ms: undefined } }], "codex")).toContain("Cache: 75% of what the last call sent was read from it.");
  });

  it("offers Compact only for the AI that holds the chat, and says why it cannot be used now (T-344)", () => {
    const show = (ais: ContextUsage[], cli: CliId, more: object = {}) => renderToStaticMarkup(<ContextPanel ais={ais} cli={cli} onCompact={async () => undefined} {...more} />);
    expect(show([claude, codex], "claude")).toMatch(/<button type="button" class="btn-light">Compact</);
    expect(show([claude, codex], "codex")).not.toContain("Compact");
    expect(show([claude], "claude", { busy: true })).toMatch(/disabled="">Compact<[\s\S]*Wait until Claude has answered/);
    expect(show([claude], "claude", { busy: true, compacting: true })).toMatch(/disabled="">Compacting…</);
    expect(show([{ ...claude, can_compact: false }], "claude")).toMatch(/disabled="">Compact<[\s\S]*Use Summarize/);
  });

  it("marks what 5ilence worked out", () => {
    const out = text([claude, codex], "codex");
    expect(out.indexOf("Codex")).toBeLessThan(out.indexOf("Claude"));
    expect(out).toMatch(/Prompt and tools of the AI\|~\|?11K\|4\.3%/);
    expect(out).toContain("The split (~) is worked out by 5ilence.");
  });

  it("an AI without a number says so instead of 0%, beside the ones that have one", () => {
    const out = text([claude], "agy");
    expect(out).toContain("|Antigravity|No number yet|Antigravity tells how full it is with its next answer.|");
    expect(out).not.toMatch(/\|0%\|/);
    expect(out).toContain("|Claude|62%|");
    expect(text([], "claude")).toContain("|Claude|No number yet|");
  });

  it("only the total is known: no rows, and it says why", () => {
    const out = text([{ ...codex, current: true, rows: [] }], "codex");
    expect(out).toContain("Codex reports only its total.");
    expect(out).not.toContain("Messages");
  });
});
