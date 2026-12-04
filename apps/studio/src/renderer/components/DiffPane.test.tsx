import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { LangContext } from "../i18n";
import type { Diff } from "../models";
import { DiffPane } from "./DiffPane";

// Monaco needs a browser; only the pane around the editor is under test.
vi.mock("@monaco-editor/react", () => ({ default: () => null, DiffEditor: () => null }));
vi.mock("../monaco", () => ({ useMonacoTheme: () => "silence-dark" }));

const code = { font: "monospace", size: 13, minimap: false };
const render = (diff: Diff | null, file: string | null) =>
  renderToStaticMarkup(
    <LangContext.Provider value="en">
      <DiffPane file={file} fileText="" diff={diff} roots={["D:/proj"]} language="plaintext" code={code} />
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
});
