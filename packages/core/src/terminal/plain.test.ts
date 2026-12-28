import { expect, it } from "vitest";
import { plainTail } from "./plain.js";

it("gives the last lines a person would read", () => {
  expect(plainTail("a\r\n\r\nb\r\nc\r\nd\r\n", 3)).toEqual(["b", "c", "d"]);
  expect(plainTail("\x1b]0;title\x07\x1b[2J\x1b[H\x1b[32m✓\x1b[0m ok\x1b[K\r\n", 3)).toEqual(["✓ ok"]);
  expect(plainTail("10%\r50%\r100%\r\ndone", 3)).toEqual(["100%", "done"]);
  expect(plainTail("one\x1b[5;1Htwo\x1b[3Cthree", 3)).toEqual(["one", "two   three"]);
  expect(plainTail("x".repeat(50), 1, 10)).toEqual([`${"x".repeat(9)}…`]);
  expect(plainTail("", 3)).toEqual([]);
});
