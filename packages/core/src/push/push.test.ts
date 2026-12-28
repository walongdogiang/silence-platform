import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { open } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GIVE_UP_MS, Push } from "./push.js";
import { browser } from "./push.testkit.js";
import type { PushAnswer } from "./webPush.js";

const DOWN: PushAnswer = { ok: false, retry: true, why: "down" };
const A = browser("https://fcm.googleapis.com/fcm/send/a").subscription;
const B = browser("https://fcm.googleapis.com/fcm/send/b").subscription;

beforeEach(() => void vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] }));
afterEach(() => void vi.useRealTimers());

function world(dataDir = mkdtempSync(path.join(os.tmpdir(), "push-"))) {
  const sent: string[] = [];
  const w = { answer: { ok: true } as PushAnswer, allowed: true };
  const make = () => new Push({ dataDir, allowed: () => w.allowed, send: async (_k, phone, what) => (sent.push(`${what} ${phone.endpoint.at(-1)}`), w.answer) });
  const file = path.join(dataDir, "push.json");
  return { ...w, w, sent, make, push: make(), file, stored: () => JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown> };
}
/** File work is real, so let it end before the next look. */
const later = async (p: Push, ms: number) => {
  await vi.advanceTimersByTimeAsync(ms);
  for (let i = 0; i < 3; i++) await p.summary();
};

describe("Push", () => {
  it.skipIf(process.platform !== "win32")("keeps the phone that asked while something else has the file open", async () => {
    vi.useRealTimers();
    const { push, make, file } = world();
    await push.subscribe(A);
    const reader = await open(file, "r");
    setTimeout(() => void reader.close(), 150);
    await push.subscribe(B);
    expect((await make().status(B.endpoint)).phone).toBe("this");
  });

  it("tells of a waiting chat only while it waits, next to the notice about a job (T-327.4)", async () => {
    const { push, sent, w } = world();
    await push.chat(() => true);
    await push.subscribe(A);
    await push.chat(() => false);
    expect(sent).toEqual([]);
    w.answer = DOWN;
    let waits = true;
    await push.notify("done");
    await push.chat(() => waits);
    expect(sent).toEqual(["done a", "chat a"]);
    await later(push, 10_000);
    expect(sent.slice(2).sort()).toEqual(["chat a", "done a"]);
    waits = false;
    w.answer = { ok: true };
    await later(push, 60_000);
    expect(sent.slice(4)).toEqual(["done a"]);
    push.stop();
  });

  it("tells the phone that asked for it, one phone at a time", async () => {
    const { push, sent } = world();
    await push.notify("done");
    expect(sent, "no phone").toEqual([]);
    expect((await push.status()).phone).toBe("none");
    await push.subscribe(A);
    expect((await push.status(A.endpoint)).phone).toBe("this");
    expect((await push.status(B.endpoint)).phone).toBe("other");
    await push.notify("done");
    await push.subscribe(B);
    await push.notify("need");
    expect(sent).toEqual(["done a", "need b"]);
    await push.forget(A.endpoint);
    expect((await push.summary()).on, "another phone's notices stay").toBe(true);
    await push.forget(B.endpoint);
    await push.notify("fail");
    expect(sent).toHaveLength(2);
  });

  it("tries again until it goes out, also after a new start of the core", async () => {
    const { w, push, make, sent, stored } = world();
    await push.subscribe(A);
    w.answer = DOWN;
    await push.notify("done");
    expect(await push.summary()).toEqual({ on: true, error: "down" });
    await later(push, 9_000);
    expect(sent).toHaveLength(1);
    await later(push, 1_000);
    expect(sent).toHaveLength(2);
    push.stop();
    w.answer = { ok: true };
    const next = make();
    await next.resume();
    expect(sent).toHaveLength(3);
    expect(await next.summary()).toEqual({ on: true });
    expect(stored().waiting).toBeUndefined();
    await next.resume();
    expect(sent).toHaveLength(3);
  });

  it("gives up in the end, and waits as long as the service asks", async () => {
    const { w, push, sent, stored } = world();
    await push.subscribe(A);
    w.answer = { ...DOWN, after: 3 * 60_000 } as PushAnswer;
    await push.notify("done");
    await later(push, 2 * 60_000);
    expect(sent).toHaveLength(1);
    await later(push, 60_000);
    expect(sent).toHaveLength(2);
    for (let t = 0; t <= GIVE_UP_MS; t += 30 * 60_000) await later(push, 30 * 60_000);
    const n = sent.length;
    expect(stored().waiting).toBeUndefined();
    await later(push, GIVE_UP_MS);
    expect(sent).toHaveLength(n);
    expect((await push.summary()).error).toBe("down");
  });

  it("sends the newer notice only", async () => {
    const { w, push, sent } = world();
    await push.subscribe(A);
    w.answer = DOWN;
    await push.notify("done");
    w.answer = { ok: true };
    await push.notify("fail");
    await later(push, 60 * 60_000);
    expect(sent).toEqual(["done a", "fail a"]);
  });

  it("lets go of a phone that is gone, of all with a new code, and is silent while access is off", async () => {
    const { w, push, sent, stored } = world();
    await push.subscribe(A);
    w.answer = { ok: false, gone: true, why: "410" };
    await push.notify("done");
    expect(await push.summary()).toEqual({ on: false, error: "410" });
    expect((await push.status(A.endpoint)).phone).toBe("gone");
    expect((await push.status(B.endpoint)).phone).toBe("none");
    await push.subscribe(A);
    w.answer = DOWN;
    await push.notify("done");
    await push.forget();
    await later(push, 60 * 60_000);
    expect(sent).toHaveLength(2);
    expect(Object.keys(stored())).toEqual(["keys"]);
    await push.subscribe(A);
    w.allowed = false;
    await push.notify("done");
    expect(sent).toHaveLength(2);
    w.allowed = true;
    await push.notify("done");
    w.allowed = false;
    await later(push, 60 * 60_000);
    expect(sent, "turned off while it waited").toHaveLength(3);
  });

  it("tests one phone and says what went wrong", async () => {
    const { w, push } = world();
    expect(await push.test(A.endpoint)).toEqual({ ok: false, error: "notices are not on for this phone" });
    await push.subscribe(A);
    expect(await push.test(A.endpoint)).toEqual({ ok: true });
    w.answer = { ok: false, why: "BadJwtToken" };
    expect(await push.test(A.endpoint)).toEqual({ ok: false, error: "BadJwtToken" });
  });

  it("keeps its key, and makes a new one when the file is damaged", async () => {
    const { push, make, file } = world();
    await push.subscribe(A);
    const { key } = await push.status();
    expect((await make().status(A.endpoint))).toEqual({ key, phone: "this" });
    writeFileSync(file, "{ half");
    const s = await make().status(A.endpoint);
    expect(s.phone).toBe("none");
    expect(s.key).not.toBe(key);
    expect(existsSync(file)).toBe(true);
  });
});
