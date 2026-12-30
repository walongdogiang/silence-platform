import { describe, expect, it } from "vitest";
import { limitText } from "./components/QuotaRing";
import { translator } from "./i18n";
import { projectsOf } from "./projects";
import { ringOf } from "./quotaUse";

const chat = (workspace: string, updatedAt: number, archived = false) => ({ workspace, updatedAt, archived });

describe("projects of a new chat", () => {
  it("the open one first, then the last used; each once, none of an archived chat", () => {
    expect(projectsOf([chat("D:\\a", 1), chat("D:\\b", 3), chat("d:/A/", 2), chat("D:\\c", 9, true), chat("D:\\d", 5), chat("", 7)], "D:\\open")).toEqual(["D:\\open", "D:\\d", "D:\\b", "d:/A/"]);
    expect(projectsOf([chat("D:\\open", 5)], "D:\\open")).toEqual(["D:\\open"]);
    expect(projectsOf([], "")).toEqual([]);
  });
});

describe("how much of its limit an AI used, in the menu", () => {
  const [now, t] = [1_000_000, translator("en")];
  it("a percent when known; nothing, never 0%, when not", () => {
    expect(limitText(ringOf({ claude: { at: now, used: 0.62 } }, "claude", undefined, now), now, t)).toBe("62% used");
    expect(limitText(ringOf({}, "codex", undefined, now), now, t)).toBe("");
    expect(limitText(ringOf({ claude: { at: now, used: 0 } }, "claude", undefined, now), now, t)).toBe("0% used");
    expect(limitText({ tone: "full" }, now, t)).toBe("Limit reached");
  });
});
