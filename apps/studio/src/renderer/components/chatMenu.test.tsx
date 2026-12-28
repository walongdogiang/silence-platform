import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { translator } from "../i18n";
import { chatActions, ChatMenu, type ChatDoes, type MenuItem } from "./chatMenu";

const tr = translator("en");

type Item = Exclude<MenuItem, "divider">;
const noop = () => {};
const chat = { id: "a", sessionId: "s1" };
const all: ChatDoes = { onRename: noop, onDelete: noop, onPin: noop, onMarkUnread: noop, onArchive: noop, onFork: noop, onOpenFolder: noop, onAttachPr: noop };
const place = { wrap: (fn: () => void) => fn, rename: noop, copy: noop, remove: noop };
const items = (c: Parameters<typeof chatActions>[0] = chat, does: ChatDoes = all, at = place) => chatActions(c, tr, does, at);
const item = (xs: MenuItem[], id: string) => xs.find((x): x is Item => x !== "divider" && x.id === id)!;

describe("chatActions: the ⋯ of a chat (T-372.5)", () => {
  it("ten rows in four groups, the risky ones last", () => {
    expect(items().map((x) => (x === "divider" ? "-" : x.label))).toEqual(["Pin", "Rename", "Mark as unread", "-", "Fork", "Open folder in VS Code", "Attach PR…", "-", "Copy as Markdown", "Copy session ID", "-", "Archive", "Delete…"]);
    expect(item(items(), "delete")).toMatchObject({ danger: true, kbd: "D" });
  });
  it("leaves out what cannot be done, and no line stands alone", () => {
    const xs = items(chat, { onRename: noop, onDelete: noop });
    expect(xs.map((x) => (x === "divider" ? "-" : x.id))).toEqual(["rename", "-", "md", "sid", "-", "delete"]);
  });
  it("says what it would undo", () => {
    expect(item(items({ ...chat, pinned: true }), "pin").label).toBe("Unpin");
    expect(item(items({ ...chat, unread: true }), "unread").label).toBe("Mark as read");
    const archived = items({ ...chat, archived: true });
    expect(item(archived, "archive").label).toBe("Unarchive");
    expect(item(archived, "pin")).toBeUndefined();
  });
  it("off before the core knows the chat, and Fork while a turn runs", () => {
    const xs = items({ id: "a", sessionId: "" }, { ...all, forkDisabled: true });
    for (const id of ["attach-pr", "sid", "fork"]) expect(item(xs, id).disabled).toBe(true);
  });
  it("runs with the chat's id and the new state", () => {
    const onPin = vi.fn();
    const onArchive = vi.fn();
    const xs = items(chat, { ...all, onPin, onArchive });
    item(xs, "pin").run();
    item(xs, "archive").run();
    expect(onPin).toHaveBeenCalledWith("a", true);
    expect(onArchive).toHaveBeenCalledWith("a", true);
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
