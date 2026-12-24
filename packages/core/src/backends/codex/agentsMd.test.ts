import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { agentsMd } from "./agentsMd.js";

function tree(files: Record<string, string>): string {
  const root = path.join(mkdtempSync(path.join(os.tmpdir(), "agents-md-")), "repo");
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    writeFileSync(path.join(root, name), text);
  }
  return root;
}

describe("agentsMd", () => {
  it("reads from the top of the repository down to the folder, the override instead of the file, nothing above", () => {
    const root = tree({ "../AGENTS.md": "ABOVE", ".git/HEAD": "x", "AGENTS.md": "TOP", "a/AGENTS.md": "PLAIN", "a/AGENTS.override.md": "OVERRIDE", "a/b/c.txt": "", "other/AGENTS.md": "OTHER" });
    const text = agentsMd(path.join(root, "a", "b"));
    expect(text.indexOf("TOP")).toBeGreaterThan(0);
    expect(text.indexOf("OVERRIDE")).toBeGreaterThan(text.indexOf("TOP"));
    for (const not of ["ABOVE", "PLAIN", "OTHER"]) expect(text).not.toContain(not);
  });

  it("without a repository only the folder itself counts; no file is no text", () => {
    const root = tree({ "AGENTS.md": "TOP", "a/AGENTS.md": "HERE", "b/x": "" });
    expect(agentsMd(path.join(root, "a"))).toContain("HERE");
    expect(agentsMd(path.join(root, "a"))).not.toContain("TOP");
    expect(agentsMd(path.join(root, "b"))).toBe("");
    expect(agentsMd(path.join(root, "gone"))).toBe("");
  });

  it("stops after 32 KiB", () => {
    const root = tree({ ".git/HEAD": "x", "AGENTS.md": "x".repeat(40_000), "a/AGENTS.md": "LATE" });
    const text = agentsMd(path.join(root, "a"));
    expect(text).not.toContain("LATE");
    expect(text.length).toBeLessThan(33_000);
  });
});
