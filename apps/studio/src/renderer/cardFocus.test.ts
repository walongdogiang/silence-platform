import { afterEach, expect, it, vi } from "vitest";
import { focusWhenFree } from "./cardFocus";

afterEach(() => vi.unstubAllGlobals());

/** A page with or without an open dialog; `change` = something on it changed. */
function page(open: boolean) {
  const p = { open, change: () => {}, watching: false };
  vi.stubGlobal("document", { body: {}, querySelector: () => (p.open ? {} : null) });
  vi.stubGlobal(
    "MutationObserver",
    class {
      constructor(f: () => void) {
        p.change = () => p.watching && f();
      }
      observe = () => void (p.watching = true);
      disconnect = () => void (p.watching = false);
    },
  );
  return p;
}

it("a card takes the focus at once when no dialog is open", () => {
  const p = page(false);
  const focus = vi.fn();
  focusWhenFree(focus);
  expect(focus).toHaveBeenCalledTimes(1);
  expect(p.watching).toBe(false);
});

it("with a dialog open it waits until that is closed, and takes the focus once", () => {
  const p = page(true);
  const focus = vi.fn();
  focusWhenFree(focus);
  p.change();
  expect(focus).not.toHaveBeenCalled();
  p.open = false;
  p.change();
  p.change();
  expect(focus).toHaveBeenCalledTimes(1);
});

it("a card that is gone before does not come back for the focus", () => {
  const p = page(true);
  const focus = vi.fn();
  focusWhenFree(focus)();
  p.open = false;
  p.change();
  expect(focus).not.toHaveBeenCalled();
});
