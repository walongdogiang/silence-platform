import { describe, expect, it } from "vitest";
import { translator } from "./i18n";
import { waitText, worthTrying } from "./limitText";
import { restoreLimits } from "./pendingRestore";

const now = new Date(2026, 11, 7, 10, 0).getTime();
const at = now + 5 * 3600_000;
const t = translator("en");

describe("a chat at its usage limit (T-415.1)", () => {
  it("says when it goes on by itself, or why it does not", () => {
    expect(waitText({ cli: "claude", resets_at: at, at }, now, t)).toBe("Claude usage limit reached · continues by itself at 3:00 PM");
    expect(waitText({ cli: "claude", resets_at: at, off: "cancelled" }, now, t)).toBe("Claude usage limit reached · resets 3:00 PM");
    expect(waitText({ cli: "claude", resets_at: at, off: "bypass" }, now, t)).toBe("Claude usage limit reached · resets 3:00 PM · does not continue by itself in Bypass");
    expect(waitText({ cli: "agy", off: "unknown" }, now, t)).toBe("Antigravity usage limit reached");
    expect(waitText({ cli: "claude", resets_at: now - 1, off: "cancelled" }, now, t)).toBe("Claude stopped at its usage limit, which has reset since");
    expect(waitText({ cli: "claude", off: "account" }, now, t)).toBe("Claude stopped at its usage limit and runs on another account now");
    expect(worthTrying({ cli: "claude", off: "account" }, now)).toBe(true);
    expect(waitText({ cli: "claude", off: "failed", why: "the folder is gone" }, now, t)).toBe("Claude could not continue by itself: the folder is gone");
  });

  it("comes back after a reload of the page, but what came meanwhile is newer", () => {
    const w = (cli: string) => ({ cli });
    const live = [{ seq: 9, session_id: "b", type: "limit_wait" }, { seq: 9, session_id: "gone", type: "limit_wait" }, { seq: 2, session_id: "a", type: "limit_wait" }];
    expect(restoreLimits({ seq: 5, limit_waits: ["a", "b", "gone"].map((session_id) => ({ session_id, wait: w("claude") })) }, live, { a: w("old"), b: w("codex") })).toEqual({ a: w("claude"), b: w("codex") });
    expect(restoreLimits({ seq: 5 }, [], { a: w("old") })).toEqual({});
  });
});
