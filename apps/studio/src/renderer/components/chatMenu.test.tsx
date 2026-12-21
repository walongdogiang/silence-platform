import { describe, expect, it, vi } from "vitest";
import { translator } from "../i18n";
import { archiveItem, attachPrItem, closeTargets, copySessionIdItem, forkItem, pinItem, type MenuItem } from "./chatMenu";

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
