import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { Perm } from "../models";
import { PermissionCard } from "./PermissionCard";

// The real button asks main first and renders nothing here; the stand-in shows what the card passes to it.
vi.mock("./VsCodeButton", () => ({
  VsCodeButton: (p: { root: string; path?: string; labeled?: string; onlyExisting?: boolean }) => (
    <button data-open={`${p.root}|${p.path}|${p.labeled}|${p.onlyExisting}`} />
  ),
}));

const noop = () => {};
const wt = "D:\\wt\\chat1";
const repo = "D:\\repo";
const render = (perm: Partial<Perm>, deny_rule?: string, state: { busy?: boolean; error?: boolean; roots?: (string | undefined)[] } = {}) =>
  renderToStaticMarkup(
    <PermissionCard
      perm={{ session_id: "s", request_id: "r", name: "Edit", input: {}, reason: "", risk: { tier: "ask", reasons: [], level: "caution", deny_rule }, ...perm }}
      busy={Boolean(state.busy)}
      error={Boolean(state.error)}
      onAnswer={noop}
      onDenyNote={noop}
      roots={"roots" in state ? state.roots : [wt, wt, repo]}
    />,
  );
const preview = (path: string) => ({ preview: { path, before: "a\n", after: "b\n" } });

describe("Open in VS Code on the permission card (T-219)", () => {
  it("last in the footer, for the file in the chat's own folder, hidden until it exists; also while sending or after an error", () => {
    for (const state of [{}, { busy: true }, { error: true }]) {
      const out = render(preview("src/a.ts"), "Edit(./src/a.ts)", state);
      expect(out).toContain('<span class="perm-spacer"></span><button data-open="D:\\wt\\chat1|src/a.ts|md|true"></button></footer>');
    }
  });

  it("works without a preview (Codex, agy) and for a file in the opened folder", () => {
    expect(render({ name: "fileChange" }, "Edit(./src/a.ts)")).toContain('data-open="D:\\wt\\chat1|src/a.ts|md|true"');
    expect(render(preview("D:\\repo\\a.ts"))).toContain('data-open="D:\\repo|D:\\repo\\a.ts|md|true"');
  });

  it("no button on other cards, outside the folders, or while the chat's folder is unknown", () => {
    expect(render({ name: "Bash", input: { command: "echo x > a.ts" } }, "Bash(echo:*)")).not.toContain("data-open");
    expect(render({ name: "Read", input: { file_path: ".env" } }, "Read(./.env)")).not.toContain("data-open");
    expect(render({ name: "mcp__db__query", input: { q: 1 } }, "mcp__db__query")).not.toContain("data-open");
    expect(render(preview("C:\\Users\\me\\a.ts"))).not.toContain("data-open");
    expect(render(preview("src/a.ts"), "Edit(./src/a.ts)", { roots: undefined })).not.toContain("data-open");
  });
});
