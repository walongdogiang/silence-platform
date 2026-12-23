import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { LangContext } from "../i18n";
import type { Diff } from "../models";
import { DiffPane } from "./DiffPane";

const code = { font: "monospace", size: 13 };
const render = (diff: Diff | null, file: string | null, fileText = "x\n", language = "plaintext") =>
  renderToStaticMarkup(
    <LangContext.Provider value="en">
      <DiffPane file={file} fileText={fileText} diff={diff} roots={["D:/proj"]} language={language} code={code} />
    </LangContext.Provider>,
  );

describe("diff pane", () => {
  it("has no file list; the header carries the path, the A/M badge and the line counts", () => {
    const edit = render({ path: "D:\\proj\\src\\app.ts", before: "a\n", after: "b\n" } as Diff, null);
    expect(edit).not.toContain("diff-files");
    expect(edit).toContain('<span class="dir">src/</span><span class="name">app.ts</span>');
    expect(edit).toContain('<i class="diff-badge mod">M</i>');
    expect(edit).toContain("diff-stat");
    expect(render({ path: "D:/proj/new.ts", before: "", after: "x\n" } as Diff, null)).toContain('<i class="diff-badge new">A</i>');
  });

  it("shows only the path when viewing a file", () => {
    const view = render(null, "README.md");
    expect(view).toContain('<span class="name">README.md</span>');
    expect(view).not.toContain("diff-badge");
    expect(view).not.toContain("diff-stat");
  });

  it("says why there is no code, without a find button", () => {
    const none = render(null, null);
    expect(none).toContain("Pick a file or wait for the agent to make a diff");
    const empty = render(null, "a.txt", "");
    expect(empty).toContain("This file is empty.");
    expect(empty).not.toContain("Find in file");
    expect(render({ path: "D:/proj/a.ts", before: "a\r\n", after: "a\n" } as Diff, null)).toContain("No content changes.");
    expect(render(null, "a.txt")).toContain("Find in file");
  });

  it("tells when a file is too large for colours, or cut", () => {
    expect(render(null, "a.ts", "let a;\n".repeat(20_001), "typescript")).toContain("Large file: shown without colors.");
    expect(render(null, "a.log", "x\n".repeat(20_001))).not.toContain("Large file");
    expect(render(null, "a.log", "x\n".repeat(200_001))).toContain("Showing the first 200,000 lines.");
  });
});
