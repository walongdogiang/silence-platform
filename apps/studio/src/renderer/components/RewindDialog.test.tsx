import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { LangContext } from "../i18n";
import type { RewindPreview } from "../rewindPlan";
import { RewindDialog } from "./RewindDialog";

const none: RewindPreview = { restore: [], remove: [], conflict: [], other: [] };
const render = (mode: "rewind" | "code", preview: RewindPreview, messages = 2) =>
  renderToStaticMarkup(
    <LangContext.Provider value="en">
      <RewindDialog mode={mode} messages={messages} preview={preview} onResult={() => {}} />
    </LangContext.Provider>,
  );
/** Checkbox inputs in order: `true` = ticked. */
const ticks = (html: string) => [...html.matchAll(/<input type="checkbox"([^>]*)>/g)].map((m) => /checked/.test(m[1]));

describe("RewindDialog (T-103.14)", () => {
  it("AI-only changes: plain confirm with the code box ticked and a summary, no file list", () => {
    const html = render("rewind", { ...none, restore: ["a.ts", "b.ts"], remove: ["new.ts"] });
    expect(html).toContain("Also restore code (3 files)");
    expect(html).toContain("2 put back, 1 deleted");
    expect(html).not.toContain("rewind-list");
    expect(ticks(html)).toEqual([true]);
  });

  it("a conflict or a command change: ticked list, conflict left unticked", () => {
    const html = render("code", { restore: ["a.ts"], remove: [], other: ["gen.ts"], conflict: ["hand.ts"] });
    expect(html).toContain("rewind-list");
    expect(html).toContain("Changed again after the AI");
    expect(ticks(html)).toEqual([true, true, false]);
  });

  it("unavailable: Rewind still cuts the conversation; Restore code only explains", () => {
    const p = { ...none, unavailable: "not a git repository" };
    const rewind = render("rewind", p);
    expect(rewind).toContain("The code can&#x27;t be restored: not a git repository");
    expect(ticks(rewind)).toEqual([]);
    expect(rewind).toContain(">Rewind<");
    const code = render("code", p);
    expect(code).toContain(">Close<");
    expect(code).not.toContain("Restore code<");
  });

  it("nothing changed since the message: Restore code says so", () => {
    expect(render("code", none)).toContain("No file has changed since this message.");
  });
});
