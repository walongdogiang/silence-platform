// The user's shared MCP servers for agy (T-379.4): what it does its own way. The rest: `shared/acp/sharedServers.ts`.
import { rmSync } from "node:fs";
import path from "node:path";
import type { CoreToolPipe } from "../shared/acp/coreToolPipe.js";
import { SharedServers, type SharedTool } from "../shared/acp/sharedServers.js";
import type { SharedMcp } from "../types.js";

export class AgySharedServers extends SharedServers {
  /** `dir`: agy's folder. `core`: the server that has `core_wait`. */
  constructor(
    mcp: SharedMcp,
    pipe: CoreToolPipe,
    private readonly dir: string,
    core: string,
  ) {
    super(mcp, pipe, core);
  }

  /** agy's own key in the arguments: there when it asks, gone when it calls, unless the tool declares it. */
  protected override ownArgs(tool: SharedTool, args: Record<string, unknown>): Record<string, unknown> {
    const { toolSummary, ...rest } = args;
    return toolSummary === undefined || Object.hasOwn((tool.inputSchema.properties ?? {}) as object, "toolSummary") ? args : rest;
  }

  /** It keeps the descriptions of the tools in files. */
  protected override gone(name: string): void {
    try {
      rmSync(path.join(this.dir, "antigravity-cli", "mcp", name), { recursive: true, force: true });
    } catch {
      /* agy still has it open: a few small files stay */
    }
  }
}
