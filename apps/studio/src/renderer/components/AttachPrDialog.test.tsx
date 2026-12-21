import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { LangContext, translator } from "../i18n";
import type { PrAttachReason } from "../types";
import { AttachPrDialog, attachPrError } from "./AttachPrDialog";

const tr = translator("en");

describe("attachPrError (T-194)", () => {
  it("has a sentence for every refusal and none for success", () => {
    const reasons: PrAttachReason[] = ["invalid_url", "no_folder", "no_repo", "other_repo", "not_found", "gh_missing", "gh_failed"];
    const texts = reasons.map((reason) => attachPrError({ ok: false, reason }, tr));
    for (const t of texts) expect(t).toMatch(/\w/);
    expect(new Set(texts).size).toBe(reasons.length);
    expect(attachPrError({ ok: false, reason: "other_repo", repos: ["me/app", "acme/app"] }, tr)).toBe("This PR isn't in this chat's repository (me/app, acme/app).");
    expect(attachPrError({ ok: true, pr: {} as never }, tr)).toBeNull();
  });
});

describe("AttachPrDialog (T-194)", () => {
  it("shows the field with a hint and a disabled Attach until something is pasted", () => {
    const html = renderToStaticMarkup(
      <LangContext.Provider value="en">
        <AttachPrDialog onAttach={async () => ({ ok: false, reason: "invalid_url" })} onClose={() => {}} />
      </LangContext.Provider>,
    );
    expect(html).toContain("Attach pull request");
    expect(html).toContain('placeholder="https://github.com/owner/repo/pull/123"');
    expect(html).toMatch(/<button type="button" class="btn-solid" disabled="">Attach<\/button>/);
  });
});
