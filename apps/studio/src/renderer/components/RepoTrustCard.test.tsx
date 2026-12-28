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
  it("title, one-line summary with the count, path chip, details folded, three buttons at create", () => {
    const html = render("en", req(true));
    expect(html).toContain("Trust this repo&#x27;s config?");
    expect(html).toContain("This repo has 6 hooks that run commands on your computer, outside the Risk Engine.");
    expect(html).toContain("D:\\repo");
    expect(html).toContain("Show 6 items");
    expect(html).toContain('aria-expanded="false"');
    expect(html).not.toContain("node scripts/todo-hook.mjs");
    expect(html.match(/<button[^>]*class="btn-(light|solid)"/g)).toHaveLength(3);
    expect(html).toContain("Run without repo config");
    expect(html).toContain("Allow");
  });

  it("has no Vietnamese text", () => {
    const html = render("en", req(true));
    expect(html).not.toMatch(/[àáảãạăâđèéêìíòóôơùúưỳý]/i);
  });

  it("mid-session: changed title and only Cancel / Allow", () => {
    const html = render("en", req(false));
    expect(html).toContain("The repo config changed");
    expect(html).not.toContain("Run without repo config");
    expect(html.match(/<button[^>]*class="btn-(light|solid)"/g)).toHaveLength(2);
  });

  it("Cancel comes first so it is the default; Esc cancels, Enter does nothing by itself", () => {
    const html = render("en", req(true));
    expect(html.indexOf(">Cancel<")).toBeLessThan(html.indexOf(">Allow<"));
    expect(keyChoice("Escape")).toBe("cancel");
    expect(keyChoice("Enter")).toBeNull();
  });
});

describe("RepoTrustCard for an AI nobody described (T-367.7)", () => {
  const files = [".foo/hooks.json", ".env"].map((file) => ({ kind: "file", file, name: file, detail: "" }));
  const of = (items: RepoReviewRequest["review"]["items"]) => render("en", { id: "rv1", review: { workspace: "D:\\repo", hash: "h", items, cli: "acp-foo", ai: "Foo", unknown: true }, atCreate: false });

  it("names the AI, says how many files, and offers only Cancel and Allow", () => {
    const html = of(files);
    expect(html).toContain("Let Foo work in this repo?");
    expect(html).toContain("5ilence cannot tell which, but 2 files may set them up.");
    expect(html).toContain("Show 2 items");
    expect(html).not.toContain("Run without repo config");
    expect(html.match(/<button[^>]*class="btn-(light|solid)"/g)).toHaveLength(2);
  });

  it("one file is one item", () => {
    expect(of(files.slice(1))).toContain("Show 1 item<");
  });

  it("nothing found: says so, with no list to open", () => {
    const html = of([]);
    expect(html).toContain("does not know every place Foo looks");
    expect(html).not.toMatch(/Show 0 items/);
  });
});

describe("RepoTrustCard rows", () => {
  it("labels each row by kind without a count", () => {
    expect(translate("en", "repoTrust.row.hook")).toBe("Hook");
    expect(translate("en", "repoTrust.row.env")).toBe("Environment variable");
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
