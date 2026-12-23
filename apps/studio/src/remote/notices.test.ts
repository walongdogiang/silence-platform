import { afterEach, describe, expect, it, vi } from "vitest";
import { lastEnded } from "./Jobs";
import type { PhoneJobSummary } from "./jobTypes";
import { inTheWay, keyBytes, syncNotices, testNotice, turnOff, turnOn, type PhoneFacts } from "./notices";

const KEY = "BAcH_-A";
const OTHER = "BAcH_-Q";
afterEach(() => void vi.unstubAllGlobals());

/** A browser with (or without) a subscription, and a core that answers `push.*`. */
function phone(o: { subKey?: string | null; core?: "this" | "other" | "none" | "gone"; answer?: NotificationPermission; refuse?: string }) {
  const order: string[] = [];
  const make = (key: string) => ({ endpoint: "https://push/1", options: { applicationServerKey: keyBytes(key).buffer }, toJSON: () => ({ endpoint: "https://push/1" }), unsubscribe: vi.fn(async () => (order.push("unsubscribe"), (sub = null), true)) });
  let sub: ReturnType<typeof make> | null = o.subKey ? make(o.subKey) : null;
  const pushManager = { getSubscription: async () => sub, subscribe: vi.fn(async () => (order.push("subscribe"), (sub = make(KEY)))) };
  vi.stubGlobal("navigator", { serviceWorker: { register: vi.fn(async () => ({})), getRegistration: async () => ({ pushManager }), ready: Promise.resolve({ pushManager }) } });
  vi.stubGlobal("Notification", { requestPermission: async () => (order.push("ask"), o.answer ?? "granted") });
  const call = (async (method: string) => {
    order.push(method);
    if (method === "push.status") return { key: KEY, phone: o.core ?? "none" };
    if (o.refuse) throw new Error(o.refuse);
    return { ok: true };
  }) as <T>(m: string, p?: unknown) => Promise<T>;
  return { call, order, sub: () => sub };
}

describe("inTheWay", () => {
  const fine: PhoneFacts = { secure: true, ios: false, standalone: false, able: true, permission: "default" };
  it.each<[Partial<PhoneFacts>, string | null]>([
    [{}, null],
    [{ permission: "granted" }, null],
    [{ secure: false, able: false }, "insecure"],
    [{ ios: true, able: false }, "home_screen"],
    [{ ios: true, standalone: true }, null],
    [{ able: false }, "unsupported"],
    [{ permission: "denied" }, "denied"],
  ])("%o → %s", (f, want) => expect(inTheWay({ ...fine, ...f })).toBe(want));
});

describe("syncNotices", () => {
  it.each([
    [null, "none", "off", ["push.status"]],
    [null, "other", "off", ["push.status"]],
    [KEY, "this", "on", ["push.status"]],
    [KEY, "other", "other", ["push.status"]],
    [KEY, "none", "on", ["push.status", "push.subscribe"]],
    [KEY, "gone", "off", ["push.status", "unsubscribe"]],
    [OTHER, "none", "off", ["push.status", "unsubscribe"]],
  ] as const)("subscription for %s, core says %s → %s", async (subKey, core, state, order) => {
    const p = phone({ subKey, core });
    expect(await syncNotices(p.call)).toEqual({ state, key: KEY });
    expect(p.order).toEqual(order);
  });
});

describe("turning notices on and off", () => {
  it("asks for permission before anything else", async () => {
    const p = phone({});
    expect(await turnOn(p.call, KEY)).toBe("on");
    expect(p.order).toEqual(["ask", "subscribe", "push.subscribe"]);
    expect(await turnOn(phone({ answer: "denied" }).call, KEY)).toBe("denied");
    expect(await turnOn(phone({ answer: "default" }).call, KEY)).toBe("off");
  });

  it("leaves no subscription behind when the core refuses it, or is not there", async () => {
    const p = phone({ refuse: "which 5ilence does not know" });
    await expect(turnOn(p.call, KEY)).rejects.toThrow("does not know");
    expect(p.sub()).toBeNull();
    const q = phone({ subKey: KEY, refuse: "not connected" });
    await expect(turnOff(q.call)).rejects.toThrow("not connected");
    expect(q.sub()).toBeNull();
    expect(await testNotice(q.call)).toContain("not on");
  });
});

it("opens the job that ended last, not the newest one", () => {
  const j = (id: string, state: string, ended_at?: string) => ({ id, state, ended_at }) as PhoneJobSummary;
  expect(lastEnded([j("c", "running"), j("b", "done", "2026-12-23T09:00"), j("a", "failed", "2026-12-23T10:00")])?.id).toBe("a");
  expect(lastEnded([j("c", "running")])).toBeUndefined();
});
