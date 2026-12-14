import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { AttentionSummary } from "../attention";
import { LangContext, translator } from "../i18n";
import type { ChatThread } from "../models";
import { AttentionChip, attentionItems } from "./AttentionChip";

const en = translator("en");
const noop = () => {};
const thread = (id: string, title: string, updatedAt = 0): ChatThread => ({ id, sessionId: `s-${id}`, workspace: "D:/w", title, preview: "", updatedAt, lines: [] });
const summary = (over: Partial<AttentionSummary> = {}): AttentionSummary => ({
  byId: {},
  counts: { waiting: 0, running: 0, new: 0 },
  rows: [],
  waitingElsewhere: 0,
  ...over,
});
const render = (s: AttentionSummary) =>
  renderToStaticMarkup(
    <LangContext.Provider value="en">
      <AttentionChip summary={s} onOpen={noop} />
    </LangContext.Provider>,
  );

describe("AttentionChip", () => {
  it("is hidden while every count is 0", () => {
    expect(render(summary())).toBe("");
    // Chats waiting only in other folders do not show the chip on their own.
    expect(render(summary({ waitingElsewhere: 2 }))).toBe("");
  });

  it("shows only the counts above 0, waiting with the hand icon, with a full label", () => {
    const out = render(summary({ counts: { waiting: 2, running: 0, new: 3 } }));
    expect(out).toMatch(/class="attention-part waiting"><svg[^>]*lucide-hand[^>]*>.*?<\/svg>2 waiting<\/span>/);
    expect(out).toContain("3 new");
    expect(out).not.toContain("running");
    expect(out).toContain('aria-label="Chats that need you: 2 waiting · 3 new"');
    expect(out).toContain('aria-haspopup="menu"');
    expect(out).toContain('aria-expanded="false"');
  });
});

describe("attentionItems", () => {
  it("lists each chat with its question or its time, and opens it", () => {
    const opened: string[] = [];
    const items = attentionItems(
      summary({
        rows: [
          { thread: thread("a", "Database"), att: { state: "waiting", kind: "question", reason: "Postgres or SQLite?" } },
          { thread: thread("b", "Deploy", 1000), att: { state: "running" } },
        ],
      }),
      en,
      1000 + 5 * 60_000,
      (id) => opened.push(id),
    );
    expect(items).toHaveLength(2);
    const [a, b] = items;
    if (a === "divider" || b === "divider" || !a || !b) throw new Error("unexpected divider");
    expect(a).toMatchObject({ label: "Database", detail: "Postgres or SQLite?" });
    expect(b).toMatchObject({ label: "Deploy", detail: "5m" });
    b.run();
    expect(opened).toEqual(["b"]);
  });

  it("ends with a line for chats waiting in other folders, not clickable", () => {
    const items = attentionItems(summary({ waitingElsewhere: 2 }), en, 0, noop);
    expect(items[0]).toBe("divider");
    expect(items[1]).toMatchObject({ label: "2 more waiting in other folders", disabled: true });
  });
});
