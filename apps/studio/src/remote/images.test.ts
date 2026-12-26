import { describe, expect, it } from "vitest";
import { addImages, MAX_CHARS, MAX_IMAGES } from "./images";

const file = (name: string) => new File(["x"], name, { type: "image/png" });
const read = async (f: File) => {
  if (f.name.endsWith(".heic")) throw new Error("no such format");
  return f.name === "big" ? "b".repeat(MAX_CHARS / 2 + 1) : f.name;
};

describe("pictures for a message", () => {
  it("takes those that fit, in order, beside those that are there", async () => {
    expect(await addImages(["a"], [file("b"), file("c")], read)).toEqual({ images: ["a", "b", "c"] });
  });

  it("says why one was left out, and keeps the others", async () => {
    expect(await addImages([], [file("x.heic"), file("b")], read)).toEqual({ images: ["b"], problem: "unreadable" });
    const many = Array.from({ length: MAX_IMAGES + 1 }, (_, i) => file(String(i)));
    expect(await addImages([], many, read)).toEqual({ images: ["0", "1", "2", "3"], problem: "tooMany" });
    const two = await addImages([], [file("big"), file("big"), file("c")], read);
    expect(two.problem).toBe("tooBig");
    expect(two.images.map((x) => x.length)).toEqual([MAX_CHARS / 2 + 1, 1]);
  });

  it("four of them fit into one message of the socket", () => {
    expect(MAX_CHARS + 100_000).toBeLessThan(16 * 1024 * 1024);
  });
});
