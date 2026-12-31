// The service worker as the browser runs it (T-280.10): a plain script with `self`.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import { describe, expect, it, vi } from "vitest";

const CODE = readFileSync(fileURLToPath(new URL("./public/sw.js", import.meta.url)), "utf8");

function worker(open: Array<{ postMessage: ReturnType<typeof vi.fn>; focus: ReturnType<typeof vi.fn> }> = [], net: () => Promise<unknown> = async () => new Response("app"), search = "?lang=en") {
  const on: Record<string, (e: unknown) => void> = {};
  const self = {
    location: { search },
    addEventListener: (name: string, fn: (e: unknown) => void) => void (on[name] = fn),
    skipWaiting: vi.fn(),
    registration: { showNotification: vi.fn(async () => {}) },
    clients: { claim: vi.fn(async () => {}), matchAll: vi.fn(async () => open), openWindow: vi.fn(async () => null) },
  };
  runInNewContext(CODE, { self, fetch: net, Response, URLSearchParams });
  const fire = async (name: string, e: Record<string, unknown>) => {
    let work: unknown;
    on[name]!({ waitUntil: (p: unknown) => (work = p), respondWith: (p: unknown) => (work = p), ...e });
    return (await work) as Response | undefined;
  };
  return { self, fire };
}

describe("service worker of the phone app", () => {
  it.each([
    ["done", "Away job done."],
    ["need", "Away job needs you."],
    ["fail", "Away job failed."],
    ["chat", "A chat is waiting for you."],
    ["constructor", "There is news about an away job."],
  ])("shows a notice for %s", async (what, body) => {
    const { self, fire } = worker();
    await fire("push", { data: { text: () => what } });
    expect(self.registration.showNotification).toHaveBeenCalledWith("5ilence", expect.objectContaining({ body, renotify: true, tag: what === "chat" ? "chat" : "away-job" }));
  });

  it("tells of an interrupted chat beside the other notices, and opens the home screen from it (T-359)", async () => {
    const { self, fire } = worker();
    await fire("push", { data: { text: () => "halt" } });
    expect(self.registration.showNotification).toHaveBeenCalledWith("5ilence", expect.objectContaining({ body: "A chat was interrupted. Open it to let it go on.", tag: "chat-halt" }));
    await fire("notificationclick", { notification: { tag: "chat-halt", close: vi.fn() } });
    expect(self.clients.openWindow).toHaveBeenCalledWith("./");
  });

  it("tells of an account to verify, apart from the jobs, and opens the home screen from it (T-417)", async () => {
    const { self, fire } = worker();
    await fire("push", { data: { text: () => "acct" } });
    expect(self.registration.showNotification).toHaveBeenCalledWith("5ilence", expect.objectContaining({ body: "An AI account has to be verified on your computer.", tag: "chat-acct" }));
    await fire("notificationclick", { notification: { tag: "chat-acct", close: vi.fn() } });
    expect(self.clients.openWindow).toHaveBeenCalledWith("./");
  });

  it.each(["done", "need", "fail", "chat", "acct", "test", "new"])("shows a notice for %s in Vietnamese (T-327.3)", async (what) => {
    const say = async (search: string) => {
      const { self, fire } = worker([], undefined, search);
      await fire("push", { data: { text: () => what } });
      return (self.registration.showNotification.mock.calls as unknown as Array<[string, { body: string }]>)[0]![1].body;
    };
    expect(await say("?lang=vi")).toMatch(/Việc nền|việc nền|chat đang chờ bạn|cần xác minh|thông báo thử/);
    expect(await say(""), "a worker from before").toBe(await say("?lang=en"));
  });

  it("shows something even for a message without text", async () => {
    const { self, fire } = worker();
    await fire("push", { data: null });
    expect(self.registration.showNotification).toHaveBeenCalledTimes(1);
  });

  it("goes to the app that is open, else opens it at the jobs", async () => {
    const close = vi.fn();
    const app = { postMessage: vi.fn(), focus: vi.fn(async () => {}) };
    const a = worker([app]);
    await a.fire("notificationclick", { notification: { close } });
    expect(app.postMessage).toHaveBeenCalledWith({ open: "jobs" });
    expect(app.focus).toHaveBeenCalled();
    expect(a.self.clients.openWindow).not.toHaveBeenCalled();
    const b = worker();
    await b.fire("notificationclick", { notification: { close } });
    expect(b.self.clients.openWindow).toHaveBeenCalledWith("./#jobs");
    expect(close).toHaveBeenCalledTimes(2);
  });

  it("a notice about a chat leads to the home screen (T-327.4)", async () => {
    const app = { postMessage: vi.fn(), focus: vi.fn(async () => {}) };
    const notification = { tag: "chat", close: vi.fn() };
    await worker([app]).fire("notificationclick", { notification });
    expect(app.postMessage).toHaveBeenCalledWith({ open: "home" });
    const b = worker();
    await b.fire("notificationclick", { notification });
    expect(b.self.clients.openWindow).toHaveBeenCalledWith("./");
  });

  it("says why the app cannot be opened, and leaves everything else to the network", async () => {
    const page = { request: { mode: "navigate" } };
    const text = async (net: () => Promise<unknown>) => (await worker([], net).fire("fetch", page))!.text();
    expect(await text(async () => new Response("app"))).toBe("app");
    expect(await text(async () => new Response("no", { status: 404 }))).toBe("no");
    expect(await text(async () => Promise.reject(new TypeError("offline")))).toContain("Tailscale is off");
    expect(await text(async () => new Response("bad gateway", { status: 502 }))).toContain("5ilence is closed");
    expect(await worker().fire("fetch", { request: { mode: "cors" } })).toBeUndefined();
    const vi = await (await worker([], async () => Promise.reject(new TypeError("offline")), "?lang=vi").fire("fetch", page))!.text();
    expect(vi).toContain('<html lang="vi">');
    expect(vi).toContain("Không nối được tới máy tính");
  });
});
