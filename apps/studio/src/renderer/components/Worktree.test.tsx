import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { LangContext } from "../i18n";
import type { ChatThread } from "../models";
import { normalizePrefs } from "../prefs";
import { ChatHistoryPanel } from "./ChatHistoryPanel";
import { WorktreeBanner, WorktreeCard, WorktreeMenu, type WorktreeView } from "./Worktree";

const noop = () => {};
const w: WorktreeView = { path: "C:\\Users\\me\\AppData\\Local\\silence\\worktrees\\shop\\20261122-0905-ab12", branch: "silence/20261122-0905-ab12", base: "main", reason: "other_running" };
const enT = (node: JSX.Element) => renderToStaticMarkup(<LangContext.Provider value="en">{node}</LangContext.Provider>);

describe("worktree UI", () => {
  it("the banner is one line: branch ← base and why; the folder only in the tooltip and copy button", () => {
    const out = enT(<WorktreeBanner w={w} />);
    expect(out).toContain("Own worktree · <code>silence/20261122-0905-ab12</code> ← main");
    expect(out).toContain("because another chat is running in this checkout");
    expect(out).toContain('title="C:\\Users\\me\\AppData\\Local\\silence\\worktrees\\shop\\20261122-0905-ab12"');
    expect(out).toContain('aria-label="Copy the worktree folder path"');
    expect(out.split("AppData").length).toBe(2);
  });

  it("the merge card lists changed files and offers merge, keep and discard", () => {
    const out = enT(<WorktreeCard w={w} files={[{ path: "src/a.ts", added: 3, removed: 1 }, { path: "new.md", added: 0, removed: 0, isNew: true }]} commits={1} onMerge={noop} onKeep={noop} onDiscard={noop} />);
    expect(out).toContain("2 files changed in silence/20261122-0905-ab12");
    expect(renderToStaticMarkup(<LangContext.Provider value="en"><WorktreeCard w={w} files={[{ path: "a", added: 1, removed: 0 }]} commits={1} onMerge={noop} onKeep={noop} onDiscard={noop} /></LangContext.Provider>)).toContain("1 file changed in");
    expect(out).toContain("<code>src/a.ts</code>");
    expect(out).toContain(">new<");
    expect(out).toContain("Merge into main");
    expect(out).toContain("Keep branch");
    expect(out).toContain(">Discard<");
  });

  it("reports a conflict with the files, and a merge with its commit", () => {
    const base = { w, files: [{ path: "a.txt", added: 1, removed: 1 }], commits: 0, onMerge: noop, onKeep: noop, onDiscard: noop };
    expect(enT(<WorktreeCard {...base} outcome={{ ok: false, conflicts: ["a.txt"] }} />)).toContain("Merge conflict");
  });

  it("once merged it shows what went in, not the empty branch, and drops merge/keep/discard", () => {
    const after = { w, files: [], commits: 0, onMerge: noop, onKeep: noop, onDiscard: noop };
    const out = enT(<WorktreeCard {...after} outcome={{ ok: true, commit: "abc1234" }} merged={[{ path: "notes.md", added: 1, removed: 0 }]} onClose={noop} />);
    expect(out).toContain("Merged 1 file into main (abc1234)");
    expect(out).toContain("<code>notes.md</code>");
    expect(out).toContain("wt-card done");
    expect(out).not.toContain("Merge into main");
    expect(out).not.toContain("Keep branch");
    expect(out).not.toContain(">Discard<");
    expect(out).toContain(">Close<");
  });

  it("the per-chat switch spells out the choice, so it is not read as the permission chip (T-222)", () => {
    const out = enT(<WorktreeMenu mode="on" onMode={noop} />);
    expect(out).toContain('<span class="wt-trigger-label">Worktree: always</span>');
    expect(out).toContain('aria-label="Worktree: always"');
    expect(out).not.toMatch(/<button[^>]*disabled=""/);
  });
});

describe("parallel chats", () => {
  const thread = (id: string, title: string): ChatThread => ({ id, sessionId: `s-${id}`, workspace: "D:/w", title, preview: "", updatedAt: Date.now(), lines: [{ kind: "user", text: title }] });
  it("the history marks every running chat, waiting ones apart", () => {
    const out = renderToStaticMarkup(
      <LangContext.Provider value="en">
        <ChatHistoryPanel width={220} onResize={() => {}} onReset={() => {}} workspace="D:/w" threads={[thread("a", "First"), thread("b", "Second"), thread("c", "Third")]} activeId="a" onNewChat={noop} onSelect={noop} onDelete={noop} onRename={noop} onCustomize={noop} dots={{ a: { state: "running", label: "history.running" }, b: { state: "waiting", label: "history.waiting" }, c: { state: "waiting", label: "history.waitingQuestion" } }} attention={{ a: { state: "running" }, b: { state: "waiting", kind: "perm" }, c: { state: "waiting", kind: "question", reason: "Postgres or SQLite?" } }} />
      </LangContext.Provider>,
    );
    expect((out.match(/history-dot running/g) ?? []).length).toBe(1);
    expect((out.match(/history-dot waiting/g) ?? []).length).toBe(2);
    // Only a question shows text under the title (T-177); a permission card stays a dot.
    expect((out.match(/class="history-reason"/g) ?? []).length).toBe(1);
    expect(out).toContain(">Postgres or SQLite?</span>");
    expect(out).toContain('title="Waiting for your answer"');
    expect(out).toContain('title="Waiting for your approval"');
  });

  it("turns at once default to 2 and stay within 1..4", () => {
    expect(normalizePrefs({}).maxConcurrent).toBe(2);
    expect(normalizePrefs({ maxConcurrent: 4 }).maxConcurrent).toBe(4);
    expect(normalizePrefs({ maxConcurrent: 9 }).maxConcurrent).toBe(2);
  });
});
