import { describe, expect, it } from "vitest";
import { QUICK_EMPTY_LIMIT, QUICK_LIMIT, quickChats, quickCommands } from "./quickOpen";
import type { MenuCmd } from "./appMenu";
import { translator } from "./i18n";
import type { ChatThread } from "./models";

const th = (id: string, over: Partial<ChatThread> = {}): ChatThread =>
  ({ id, sessionId: "s" + id, workspace: "/w", title: "Chat " + id, preview: "", updatedAt: Number(id) || 0, lines: [], started: true, ...over }) as ChatThread;
const title = (t: ChatThread) => t.title;
const ids = (xs: { id: string }[]) => xs.map((x) => x.id);

describe("quickChats (T-224)", () => {
  it("empty query: latest 8, newest first, open chat last", () => {
    const threads = Array.from({ length: 12 }, (_, i) => th(String(i + 1)));
    expect(ids(quickChats(threads, "/w", "", "", title))).toEqual(["12", "11", "10", "9", "8", "7", "6", "5"]);
    expect(ids(quickChats(threads, "/w", "12", "", title)).at(-1)).toBe("12");
    expect(quickChats(threads, "/w", "12", "", title)).toHaveLength(QUICK_EMPTY_LIMIT);
  });

  it("ignores case and accents in title and preview", () => {
    const threads = [th("1", { title: "Cửa sổ Đăng nhập" }), th("2", { preview: "fix the Login bug" }), th("3")];
    expect(ids(quickChats(threads, "/w", "", "cua so dang", title))).toEqual(["1"]);
    expect(ids(quickChats(threads, "/w", "", "LOGIN", title))).toEqual(["2"]);
  });

  it("matches the shown title, not the stored one", () => {
    const threads = [th("1", { title: "Đoạn chat mới" })];
    const shown = () => "New chat";
    expect(ids(quickChats(threads, "/w", "", "new chat", shown))).toEqual(["1"]);
  });

  it("leaves out other folders and chats that never had a message", () => {
    const threads = [th("1", { workspace: "/other" }), th("2", { started: false, lines: [] }), th("3")];
    expect(ids(quickChats(threads, "/w", "", "chat", title))).toEqual(["3"]);
  });

  it("a chat with lines but no started flag still counts; archived chats are listed and flagged", () => {
    const threads = [th("1", { started: false, lines: [{ kind: "user", text: "hi" }] as ChatThread["lines"] }), th("2", { archived: true })];
    const out = quickChats(threads, "/w", "", "chat", title);
    expect(ids(out)).toEqual(["2", "1"]);
    expect(out[0].archived).toBe(true);
  });

  it("a typed query lists up to 50 chats", () => {
    const threads = Array.from({ length: 80 }, (_, i) => th(String(i + 1)));
    expect(quickChats(threads, "/w", "", "chat", title)).toHaveLength(QUICK_LIMIT);
  });
});

describe("quickCommands (T-224, T-372.5)", () => {
  const can: MenuCmd[] = ["newChat", "openFolder", "settings", "togglePreview", "terminal", "quit"];
  const label = translator("en");
  const cmds = (q: string, able = can) => quickCommands(q, able, label).map((c) => c.cmd);
  it("the usual four while nothing is typed; one that does nothing now is left out", () => {
    expect(cmds("")).toEqual(["newChat", "settings", "terminal", "togglePreview"]);
    expect(cmds("", can.slice(1))).toEqual(["settings", "terminal", "togglePreview"]);
  });
  it("any other by its name", () => {
    expect(cmds("TERM")).toEqual(["terminal"]);
    expect(cmds("quit")).toEqual(["quit"]);
    expect(cmds("zzz")).toEqual([]);
  });
});
