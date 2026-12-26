import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { translator } from "../i18n";
import type { PrInfo } from "../types";
import { archiveItem, attachPrItem, ChatMenu, closeTargets, copySessionIdItem, detachPrItems, forkItem, pinItem, type MenuItem } from "./chatMenu";

const tabs = ["a", "b", "c", "d"];
const tr = translator("en");

describe("closeTargets", () => {
  it("self closes only that tab", () => {
    expect(closeTargets(tabs, "b", "self")).toEqual(["b"]);
  });
  it("others keeps only the clicked tab", () => {
    expect(closeTargets(tabs, "b", "others")).toEqual(["a", "c", "d"]);
    expect(closeTargets(["a"], "a", "others")).toEqual([]);
  });
  it("right closes the tabs after it, nothing for the last tab", () => {
    expect(closeTargets(tabs, "b", "right")).toEqual(["c", "d"]);
    expect(closeTargets(tabs, "d", "right")).toEqual([]);
  });
  it("all closes every tab", () => {
    expect(closeTargets(tabs, "c", "all")).toEqual(tabs);
  });
  it("unknown id closes nothing", () => {
    expect(closeTargets(tabs, "zz", "all")).toEqual([]);
  });
});

function item(x: MenuItem) {
  if (x === "divider") throw new Error("divider");
  return x;
}

describe("shared menu items", () => {
  it("pin toggles label with state and keeps the P shortcut", () => {
    expect(item(pinItem({ pinned: false }, tr, () => {})).label).toBe("Pin");
    const on = item(pinItem({ pinned: true }, tr, () => {}));
    expect(on.label).toBe("Unpin");
    expect(on.kbd).toBe("P");
  });
  it("archive toggles label with state", () => {
    expect(item(archiveItem({ archived: false }, tr, () => {})).label).toBe("Archive");
    expect(item(archiveItem({ archived: true }, tr, () => {})).label).toBe("Unarchive");
  });
  it("copy session id is disabled before the chat has a session", () => {
    expect(item(copySessionIdItem({ sessionId: "" }, tr, () => {})).disabled).toBe(true);
    expect(item(copySessionIdItem({ sessionId: "s1" }, tr, () => {})).disabled).toBe(false);
  });
  it("fork carries the disabled flag and runs the given action", () => {
    const run = vi.fn();
    const f = item(forkItem(tr, true, run));
    expect(f.disabled).toBe(true);
    f.run();
    expect(run).toHaveBeenCalledOnce();
  });
});

describe("attachPrItem (T-194)", () => {
  it("is Attach PR…, off for a chat the core does not know yet", () => {
    const run = vi.fn();
    const on = attachPrItem({ sessionId: "s1" }, tr, run) as Exclude<MenuItem, "divider">;
    expect(on).toMatchObject({ id: "attach-pr", label: "Attach PR…", disabled: false });
    on.run();
    expect(run).toHaveBeenCalledOnce();
    expect((attachPrItem({ sessionId: "" }, tr, run) as Exclude<MenuItem, "divider">).disabled).toBe(true);
  });
});

describe("detachPrItems (T-259)", () => {
  const pr = (repo: string, number: number) => ({ url: `https://github.com/${repo}/pull/${number}`, repo, number }) as PrInfo;
  const labels = (prs?: PrInfo[]) => detachPrItems(prs, tr, () => () => {}).map((x) => item(x).label);

  it("is one item per PR by number whatever order they come in, none without a PR", () => {
    expect(labels()).toEqual([]);
    expect(labels([])).toEqual([]);
    expect(labels([pr("acme/app", 12)])).toEqual(["Detach PR #12"]);
    expect(labels([pr("acme/app", 12), pr("acme/app", 9)])).toEqual(["Detach PR #9", "Detach PR #12"]);
  });
  it("adds the repo only to PRs that share a number", () => {
    expect(labels([pr("me/app", 7), pr("acme/app", 7), pr("acme/app", 8)])).toEqual(["Detach PR acme/app#7", "Detach PR me/app#7", "Detach PR #8"]);
  });
  it("runs with the link of its own PR, at once and not in red", () => {
    const run = vi.fn();
    const second = item(detachPrItems([pr("acme/app", 9), pr("acme/app", 12)], tr, (url) => () => run(url))[1]!);
    expect(second.danger).toBeUndefined();
    second.run();
    expect(run.mock.calls).toEqual([["https://github.com/acme/app/pull/12"]]);
  });
});

describe("ChatMenu", () => {
  it("a switch says whether it is on (T-351.4), an ordinary item does not", () => {
    const item = (id: string, checked?: boolean): MenuItem => ({ id, label: id, icon: null, ...(checked === undefined ? {} : { checked }), run: () => {} });
    const html = renderToStaticMarkup(<ChatMenu anchor={{ x: 0, y: 0 }} items={[item("plain"), item("on", true), item("off", false)]} onClose={() => {}} />);
    expect(html.match(/role="menuitem"/g)).toHaveLength(1);
    expect(html.match(/role="menuitemcheckbox" aria-checked="(true|false)"/g)).toEqual(['role="menuitemcheckbox" aria-checked="true"', 'role="menuitemcheckbox" aria-checked="false"']);
    expect(html.match(/history-menu-check/g)).toHaveLength(1);
  });
});
