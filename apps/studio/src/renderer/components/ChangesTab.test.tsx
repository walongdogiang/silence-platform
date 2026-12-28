import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { explainPrompt } from "../chatChanges";
import { LangContext } from "../i18n";
import type { ChatChangedFile, ChatChanges } from "../types";
import { ChangesTab } from "./ChangesTab";

const f = (path: string, over: Partial<ChatChangedFile> = {}): ChatChangedFile => ({ path, change: "modified", by: "tool", added: 3, removed: 1, ...over });
const render = (changes: ChatChanges | undefined, over: Partial<Parameters<typeof ChangesTab>[0]> = {}) =>
  renderToStaticMarkup(
    <LangContext.Provider value="en">
      <ChangesTab sessionId="s" workspace="D:/p" roots={["D:/p"]} scope="chat" onScope={() => {}} read={{ changes, failed: false, retry: () => {} }} coreOn running={false} latest={null} latestIsNew={false} pickLatest={false} onPicked={() => {}} code={{ font: "monospace", size: 13 }} onExplain={() => {}} {...over} />
    </LangContext.Provider>,
  );

describe("ChangesTab", () => {
  it("lists what the AI wrote, picks the first, and folds what others changed under it", () => {
    const html = render({ root: "D:/p", files: [f("src/a.ts"), f("b.ts", { change: "deleted" }), f("made.log", { by: "other" })] });
    expect(html).toContain('<span class="changed-name">a.ts</span><span class="changed-dir">src</span>');
    expect(html.match(/aria-current="true"/g)).toHaveLength(1);
    expect(html).toContain('aria-label="Deleted"');
    expect(html).toContain("Also changed while the AI worked (1)");
    expect(html).not.toContain("made.log");
    expect(html).toContain("Reading the changes…");
  });

  it("nothing by the AI: the others are open", () => {
    expect(render({ root: "D:/p", files: [f("made.log", { by: "other" })] })).toContain("made.log");
  });

  it("says why there is nothing", () => {
    expect(render({ root: "D:/p", files: [] })).toContain("No changes yet");
    expect(render({ root: "D:/p", files: [] })).not.toContain("Explain simply");
    expect(render({ root: "D:/p", files: [] }, { scope: "turn" })).toContain("The last answer changed no files");
    expect(render({ files: [], no_git: true })).toContain("This folder has no git");
    expect(render(undefined)).toContain("Reading the changes…");
    expect(render(undefined, { coreOn: false })).toContain("once the chat is ready");
    expect(render(undefined, { read: { failed: true, retry: () => {} } })).toContain("Try again");
  });

  it("a file whose change is not kept, or has no text, says so", () => {
    expect(render({ root: "D:/p", files: [f("a", { kept: "gone", added: undefined })] })).toContain("is not kept any more");
    expect(render({ root: "D:/p", files: [f("a", { kind: "mode" })] })).toContain("permissions changed");
    expect(render({ root: "D:/p", files: [f("a")], cut: true })).toContain("Only the first 500 files");
  });

  it("the latest edit has a row while a turn runs, and when the list will never have it", () => {
    const latest = { path: "D:\\p\\src\\a.ts", before: "a\n", after: "b\n" };
    const list = { root: "D:/p", files: [f("src/a.ts")] };
    expect(render(list, { latest })).not.toContain("latest edit");
    expect(render(list, { latest, running: true, latestIsNew: true })).toContain("latest edit");
    expect(render({ files: [], no_git: true }, { latest })).toContain("latest edit");
  });

  it("Explain simply says why it is off", () => {
    expect(render({ root: "D:/p", files: [f("a")] }, { explainOff: "changed.explainWaiting" })).toMatch(/disabled="" title="Answer the AI first"/);
    expect(explainPrompt("turn")).toContain("your last answer");
    expect(explainPrompt("chat")).toContain("do not change anything");
  });
});
