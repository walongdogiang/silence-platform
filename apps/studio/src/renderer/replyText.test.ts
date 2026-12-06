import { describe, expect, it } from "vitest";
import { addReplyBlock } from "./replyText";

describe("addReplyBlock (T-126)", () => {
  it("starts a new paragraph for each block", () => {
    expect(addReplyBlock(addReplyBlock("", "Now mul."), "Now div.")).toBe("Now mul.\n\nNow div.");
  });

  it("skips whitespace-only blocks and trims the newlines at the seam", () => {
    let s = addReplyBlock("", "Now mul.\n");
    s = addReplyBlock(s, "\n\n");
    s = addReplyBlock(s, "\n\nNow div.");
    expect(s).toBe("Now mul.\n\nNow div.");
  });

  it("keeps the first block and a block's indentation as they are", () => {
    expect(addReplyBlock("", "  a")).toBe("  a");
    expect(addReplyBlock("x", "    code")).toBe("x\n\n    code");
  });
});
