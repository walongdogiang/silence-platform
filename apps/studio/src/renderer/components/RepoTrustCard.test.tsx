import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { LangContext, translate, type Lang } from "../i18n";
import { countKinds, keyChoice, RepoTrustCard, type RepoReviewRequest } from "./RepoTrustCard";

const hooks = ["SessionStart", "UserPromptSubmit", "PreToolUse", "PostToolUse", "Stop", "Notification"].map((name) => ({
  kind: "hook",
  file: ".claude/settings.json",
  name,
  detail: "node scripts/todo-hook.mjs",
}));
const req = (atCreate: boolean): RepoReviewRequest => ({ id: "rv1", review: { workspace: "D:\\repo", hash: "h", items: hooks }, atCreate });
const render = (lang: Lang, r: RepoReviewRequest) =>
  renderToStaticMarkup(
    <LangContext.Provider value={lang}>
      <RepoTrustCard req={r} onAnswer={() => {}} />
    </LangContext.Provider>,
  );

describe("RepoTrustCard", () => {
  it("vi: title, one-line summary with the count, path chip, details folded, three buttons at create", () => {
    const html = render("vi", req(true));
    expect(html).toContain("Tin cấu hình của repo này?");
    expect(html).toContain("Repo có 6 hook sẽ tự chạy lệnh trên máy bạn, ngoài Risk Engine.");
    expect(html).toContain("D:\\repo");
    expect(html).toContain("Xem 6 mục");
    expect(html).toContain('aria-expanded="false"');
    expect(html).not.toContain("node scripts/todo-hook.mjs");
    expect(html.match(/<button[^>]*class="btn-(light|solid)"/g)).toHaveLength(3);
    expect(html).toContain("Chạy không dùng cấu hình repo");
    expect(html).toContain("Cho phép");
  });

  it("en: same card in English, no Vietnamese text", () => {
    const html = render("en", req(true));
    expect(html).toContain("Trust this repo&#x27;s config?");
    expect(html).toContain("This repo has 6 hooks that run commands");
    expect(html).toContain("Run without repo config");
    expect(html).not.toMatch(/[àáảãạăâđèéêìíòóôơùúưỳý]/i);
  });

  it("mid-session: changed title and only Cancel / Allow", () => {
    const html = render("vi", req(false));
    expect(html).toContain("Cấu hình repo vừa đổi");
    expect(html).not.toContain("Chạy không dùng cấu hình repo");
    expect(html.match(/<button[^>]*class="btn-(light|solid)"/g)).toHaveLength(2);
  });

  it("Cancel comes first so it is the default; Esc cancels, Enter does nothing by itself", () => {
    const html = render("en", req(true));
    expect(html.indexOf(">Cancel<")).toBeLessThan(html.indexOf(">Allow<"));
    expect(keyChoice("Escape")).toBe("cancel");
    expect(keyChoice("Enter")).toBeNull();
  });
});

describe("RepoTrustCard rows", () => {
  it("labels each row by kind without a count", () => {
    expect(translate("en", "repoTrust.row.hook")).toBe("Hook");
    expect(translate("vi", "repoTrust.row.env")).toBe("Biến môi trường");
  });
});

describe("countKinds", () => {
  it("counts per kind in a fixed order; unknown kinds count as unreadable", () => {
    const items = [
      { kind: "env", file: "f", name: "A", detail: "1" },
      ...hooks.slice(0, 2),
      { kind: "weird", file: "f", name: "B", detail: "" },
    ];
    expect(countKinds(items)).toEqual([
      ["hook", 2],
      ["env", 1],
      ["invalid", 1],
    ]);
  });
});
