import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { LangContext, translator } from "../i18n";
import { KeptWorktreeToast, keptWorktreeText } from "./KeptWorktreeToast";

describe("KeptWorktreeToast (T-146)", () => {
  it("says why the worktree stayed, for every reason the core sends", () => {
    const t = translator("en");
    expect(keptWorktreeText(t, "Fix login", "dirty")).toBe("Kept the worktree of “Fix login”: it has uncommitted changes. Merge or delete it with git.");
    for (const r of ["unmerged", "shared", "failed"] as const) expect(keptWorktreeText(t, "x", r)).not.toContain("{reason}");
  });

  it("shows the folder so the user can find the work", () => {
    const html = renderToStaticMarkup(
      <LangContext.Provider value="en">
        <KeptWorktreeToast title="Fix login" path="C:/wt/shop/20261207-0931-a1b2" reason="unmerged" onClose={() => {}} />
      </LangContext.Provider>,
    );
    expect(html).toContain("C:/wt/shop/20261207-0931-a1b2");
    expect(html).toContain("commits not merged");
  });
});
