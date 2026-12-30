import { describe, expect, it } from "vitest";
import { againOf, backInBox, namesOwn, NO_DRAFT, NO_NUMBERS, nextImage, numbered, renumber, unnumbered, withImage, withoutImage } from "./imageNumbers";
import { cutParams, summarizeLines } from "./messageMenu";
import type { ChatLine } from "./models";
import { linesOfRecords } from "./openedChat";

const user = (text: string, n = 0, imageFrom?: number): ChatLine => ({ kind: "user", text, ...(n ? { images: Array.from({ length: n }, (_, i) => `${text}${i}`) } : {}), ...(imageFrom !== undefined ? { imageFrom } : {}) });

describe("the next number", () => {
  it("counts every message with images, also old ones and those of the phone", () => {
    expect(nextImage([])).toBe(1);
    expect(nextImage([user("old", 3), { kind: "token", text: "x" }, user("b"), user("new", 2, 4)])).toBe(6);
    expect(nextImage([{ kind: "user", text: "", imageCount: 2, imageFrom: 4 }])).toBe(6);
    // Gone from the store, or some of them: the count stays.
    expect(nextImage([{ kind: "user", text: "", images: ["a"], imageIds: ["1", "2", "3"], imageFrom: 1 }])).toBe(4);
    expect(nextImage(linesOfRecords([{ type: "user", text: "p", images: 2, image_from: 3 }]))).toBe(5);
  });

  it("not those of a message the core never got", () => {
    const said = user("b", 2, 2);
    expect(nextImage(unnumbered([user("a", 1, 1), said], said))).toBe(2);
    expect(unnumbered([said], said)[0]).toMatchObject({ imageFrom: NO_NUMBERS });
  });

  it("goes on over a summary, as the core keeps what it stands for", () => {
    const lines = [user("a", 2, 1), user("b", 1, 3), user("c", 1, 4)];
    expect(nextImage(summarizeLines(lines, 1, "from", "s", 2, 0))).toBe(5);
    expect(nextImage(summarizeLines(lines, 2, "upto", "s", 2, 0))).toBe(5);
    expect(nextImage(summarizeLines([user("a", 2, 1), user("b")], 1, "upto", "s", 1, 0))).toBe(3);
  });
});

describe("the text follows", () => {
  it("removing an image", () => {
    const text = "old [Image #2], [Image #4] and [Image #5] with [Image #6]";
    expect(withoutImage(text, 4, 6)).toBe("old [Image #2], and [Image #4] with [Image #5]");
    expect(withoutImage("[Image #4] x", 4, 4)).toBe(" x");
    expect(withoutImage("[Image #9]", 4, 6)).toBe("[Image #9]");
  });

  it("naming one at the caret", () => {
    expect(withImage("see ", 4, 4)).toEqual({ text: "see [Image #4] ", caret: 15 });
    expect(withImage("see it", 4, 3)).toEqual({ text: "see [Image #4] it", caret: 14 });
    expect(withImage("", 1, 0).text).toBe("[Image #1] ");
  });

  it("another first number; numbers that are not its own stay", () => {
    expect(renumber("[Image #1] [Image #4] [Image #5]", 4, 2, 5)).toBe("[Image #1] [Image #5] [Image #6]");
    expect(againOf({ prompt: "a [Image #4]", images: ["x", "y"], imageFrom: 4 })).toEqual({ text: "a [Image #6]", images: ["x", "y"], from: 6 });
    // Images added while its turn ran stand after its own, or the text would name one of them.
    expect(againOf({ prompt: "fix [Image #1]", images: ["x"], imageFrom: 1 }, ["new"])).toEqual({ text: "fix [Image #2]", images: ["x", "new"], from: 2 });
    expect(againOf({ prompt: "fix [Image #4]", images: ["x"], imageFrom: 4 }, [], true)).toEqual({ text: "fix [Image #4]", images: ["x"], from: 4 });
    expect([namesOwn("a [Image #4]", 4, 1), namesOwn("a [Image #3]", 4, 1), namesOwn("a", 1, 1)]).toEqual([true, false, false]);
    expect(againOf({ prompt: "a [Image #4]" }).text).toBe("a [Image #4]");
    expect(numbered([user("a", 1, 1), user("b", 1, 1), { kind: "token", text: "" }], "b", 2)[1]).toMatchObject({ text: "b", imageFrom: 2 });
  });
});

describe("a message back in the box", () => {
  const said = { kind: "user", text: "m [Image #4] [Image #1]", images: ["a", "b"], imageFrom: 4 } as const;
  const message = { ...said, images: [...said.images] };

  it("its images first, the draft's after them, and each text names its own", () => {
    expect(backInBox(message, { text: "d [Image #9]", images: ["c", "d"], from: 8 }, 4)).toEqual({ text: "m [Image #4] [Image #1]\n\nd [Image #7]", images: ["a", "b", "c", "d"], from: 4 });
    expect(backInBox(message, NO_DRAFT, 6)).toEqual({ text: "m [Image #6] [Image #1]", images: ["a", "b"], from: 6 });
  });

  it("the draft is that message, given back when its turn failed: once is enough", () => {
    const again = againOf({ prompt: message.text, images: message.images, imageFrom: 4 });
    expect(backInBox(message, { ...again, images: message.images }, 4)).toEqual({ text: message.text, images: ["a", "b"], from: 4 });
  });

  it("the draft names images of messages that go: this one's are in the box, the others are not named any more", () => {
    const first = { text: "a", images: ["a"], imageFrom: 1 };
    expect(backInBox(first, { text: "[Image #2] like [Image #3], [Image #1]", images: ["c"], from: 3 }, 1).text).toBe("a\n\nlike [Image #2], [Image #1]");
    expect(backInBox(first, { text: "x [Image #2]", images: [], from: 3 }, 1).text).toBe("a\n\nx");
  });

  it("without its images: they are not named, or the next one added would be taken for them", () => {
    expect(backInBox({ text: message.text, imageCount: 2, imageFrom: 4 }, NO_DRAFT, 4)).toEqual({ text: "m [Image #1]", images: [], from: 4 });
  });

  it("an old message has no numbers; plain drafts as before", () => {
    expect(backInBox({ text: "msg", images: ["a"] }, { text: "msg", images: ["a"], from: 3 }, 1)).toEqual({ text: "msg", images: ["a"], from: 1 });
    expect(backInBox({ text: "msg" }, { text: "draft", images: [], from: 1 }, 1).text).toBe("msg\n\ndraft");
  });

  it("the core is told which message of images only is meant", () => {
    expect(cutParams([user("a"), user("", 2, 3)], 1)).toMatchObject({ keep_user_turns: 1, text: "[Image #3]", pick: 1 });
    expect(cutParams([user("", 2)], 0)).toMatchObject({ keep_user_turns: 0, text: "", pick: 0 });
  });
});
