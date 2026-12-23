import { describe, expect, it } from "vitest";
import { latestOnly } from "./latestOnly";

describe("latestOnly", () => {
  it("lets only the newest request act, whatever order they end in", () => {
    const opening = latestOnly();
    const first = opening.begin();
    const second = opening.begin();
    expect(second()).toBe(true);
    expect(first()).toBe(false);
  });

  it("drops the request in flight on cancel, not the next one", () => {
    const opening = latestOnly();
    const closed = opening.begin();
    opening.cancel();
    expect(closed()).toBe(false);
    expect(opening.begin()()).toBe(true);
  });
});
