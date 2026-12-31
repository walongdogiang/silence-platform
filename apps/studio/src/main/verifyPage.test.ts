import { describe, expect, it, vi } from "vitest";
import { routeRpc } from "./coreRoute";
import { openVerifyPage } from "./verifyPage";

describe("openVerifyPage (T-421)", () => {
  it("opens the core's link and answers without it", async () => {
    const open = vi.fn(async () => undefined);
    const url = "https://accounts.google.com/v3/signin/continue?plt=SECRET";
    expect(await openVerifyPage(async () => ({ url }), open)).toEqual({ opened: true });
    expect(open).toHaveBeenCalledWith(url);
  });

  it("opens nothing else, and no error has the link", async () => {
    const open = vi.fn(async () => Promise.reject(new Error("cannot open SECRET")));
    for (const url of ["http://accounts.google.com/SECRET", "https://accounts.google.com.evil.example/SECRET", "https://x@accounts.google.com/SECRET", "file:///SECRET", "SECRET", undefined])
      await expect(openVerifyPage(async () => ({ url }), open)).rejects.toThrow(/^that page cannot be opened from here$/);
    expect(open).not.toHaveBeenCalled();
    await expect(openVerifyPage(async () => ({ url: "https://accounts.google.com/SECRET" }), open)).rejects.toThrow(/^the browser could not be opened$/);
  });

  it("the renderer cannot ask the core for the link itself", () => {
    expect(routeRpc("accounts.verify_link", { cli: "agy" }, true)).toMatchObject({ to: "error" });
    expect(routeRpc("accounts.verify_continue", { cli: "agy" }, true)).toMatchObject({ to: "core" });
  });
});
