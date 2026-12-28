import { describe, expect, it } from "vitest";
import { QUICK_EMPTY_LIMIT, QUICK_LIMIT, quickChats, quickCommands, quickExternal, rowOf } from "./quickOpen";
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
    expect(ids(quickChats(threads, "", "", title))).toEqual(["12", "11", "10", "9", "8", "7", "6", "5"]);
    expect(ids(quickChats(threads, "12", "", title)).at(-1)).toBe("12");
    expect(quickChats(threads, "12", "", title)).toHaveLength(QUICK_EMPTY_LIMIT);
  });

  it("ignores case and accents in title and preview", () => {
    const threads = [th("1", { title: "Cửa sổ Đăng nhập" }), th("2", { preview: "fix the Login bug" }), th("3")];
    expect(ids(quickChats(threads, "", "cua so dang", title))).toEqual(["1"]);
    expect(ids(quickChats(threads, "", "LOGIN", title))).toEqual(["2"]);
  });

  it("matches the shown title, not the stored one", () => {
    const threads = [th("1", { title: "Đoạn chat mới" })];
    const shown = () => "New chat";
    expect(ids(quickChats(threads, "", "new chat", shown))).toEqual(["1"]);
  });

  it("covers every project and says which; leaves out chats that never had a message", () => {
    const threads = [th("1", { workspace: "D:/work/site" }), th("2", { started: false, lines: [] }), th("3", { workspace: "D:/work/shop" }), th("4", { workspace: "D:/old/shop" })];
    expect(quickChats(threads, "", "chat", title).map((c) => [c.id, c.project])).toEqual([
      ["4", "shop (old)"],
      ["3", "shop (work)"],
      ["1", "site"],
    ]);
  });

  it("a chat with lines but no started flag still counts; an archived chat is found by name and flagged, not offered before anything is typed", () => {
    const threads = [th("1", { started: false, lines: [{ kind: "user", text: "hi" }] as ChatThread["lines"] }), th("2", { archived: true })];
    const out = quickChats(threads, "", "chat", title);
    expect(ids(out)).toEqual(["2", "1"]);
    expect(out[0].archived).toBe(true);
    expect(ids(quickChats(threads, "", "", title))).toEqual(["1"]);
  });

  it("a typed query lists up to 50 chats", () => {
    const threads = Array.from({ length: 80 }, (_, i) => th(String(i + 1)));
    expect(quickChats(threads, "", "chat", title)).toHaveLength(QUICK_LIMIT);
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

describe("the rest of Search (T-372.15)", () => {
  it("sessions from elsewhere: by name or folder, none while nothing is typed", () => {
    const items = [
      { backend_session_id: "a", title: "Sửa đăng nhập", workspace: "D:/work/shop", updated_at: "" },
      { backend_session_id: "b", title: "", workspace: "D:/work/site", updated_at: "" },
    ];
    const found = (q: string) => quickExternal(items, q).map((x) => x.backend_session_id);
    expect(found(" ")).toEqual([]);
    expect(found("sua dang")).toEqual(["a"]);
    expect(found("SITE")).toEqual(["b"]);
  });

  it("the highlighted row goes by its key: rows that come late change nothing", () => {
    expect(rowOf(["chat:1", "cmd:stop"], null, true)).toBe(0);
    expect(rowOf(["chat:1", "cmd:stop"], "cmd:stop", true)).toBe(1);
    expect(rowOf(["chat:1", "cmd:stop", "msg:s:0:user:0"], "cmd:stop", false)).toBe(1);
  });

  it("the row of last time is still to come: Enter runs nothing meanwhile, and the first row once it is known to be gone", () => {
    expect(rowOf(["chat:1"], "msg:s:0:user:0", true)).toBe(-1);
    expect(rowOf(["chat:1"], "msg:s:0:user:0", false)).toBe(0);
    expect(rowOf([], null, false)).toBe(-1);
  });
});
