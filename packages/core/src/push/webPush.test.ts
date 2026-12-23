import { createPublicKey, verify } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { browser } from "./push.testkit.js";
import { encrypt, newKeys, readPhone, sendPush } from "./webPush.js";

const bytes = (s: string) => Buffer.from(s, "base64url");

const answer = (status: number, body = "", headers: Record<string, string> = {}) => vi.fn<typeof fetch>(async () => new Response(status === 204 ? null : body, { status, headers }));

describe("web push", () => {
  it("encrypts the example of RFC 8291 to the letter", () => {
    const got = encrypt(
      "When I grow up, I want to be a watermelon",
      { p256dh: "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4", auth: "BTBZMqHH6r4Tts7J_aSIgg" },
      { privateKey: bytes("yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw"), salt: bytes("DGv6ra1nlYgDCS1FRnbzlw") },
    );
    expect(got.toString("base64url")).toBe("DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN");
  });

  it("sends four letters, signed with our key and for that service only", async () => {
    const [keys, b, post] = [newKeys(), browser("https://web.push.apple.com/QOabc"), answer(201)];
    expect(await sendPush(keys, b.phone, "need", post)).toEqual({ ok: true });
    const [url, init] = post.mock.calls[0]!;
    expect(url).toBe(b.phone.endpoint);
    expect(b.read(init!.body as Uint8Array)).toBe("need");
    const headers = init!.headers as Record<string, string>;
    expect(headers).toMatchObject({ TTL: "86400", Urgency: "high", "Content-Encoding": "aes128gcm" });
    const [, token, key] = /^vapid t=([^,]+), k=(.+)$/.exec(headers.Authorization!)!;
    expect(key).toBe(keys.publicKey);
    const [head, claims, signature] = token!.split(".");
    expect(JSON.parse(bytes(head!).toString())).toEqual({ typ: "JWT", alg: "ES256" });
    const c = JSON.parse(bytes(claims!).toString()) as { aud: string; exp: number; sub: string };
    expect(c).toMatchObject({ aud: "https://web.push.apple.com", sub: "mailto:push@example.com" });
    expect(c.exp * 1000 - Date.now()).toBeLessThan(24 * 60 * 60_000);
    const p = bytes(keys.publicKey);
    const pub = createPublicKey({ format: "jwk", key: { kty: "EC", crv: "P-256", x: p.subarray(1, 33).toString("base64url"), y: p.subarray(33).toString("base64url") } });
    expect(verify("sha256", Buffer.from(`${head}.${claims}`), { key: pub, dsaEncoding: "ieee-p1363" }, bytes(signature!))).toBe(true);

    await sendPush(keys, b.phone, "done", post);
    expect((post.mock.calls[1]![1]!.headers as Record<string, string>).Authorization, "one token for an hour").toBe(headers.Authorization);
    expect((post.mock.calls[1]![1]!.body as Uint8Array).length).toBe((init!.body as Uint8Array).length);
  });

  it("tells a phone that is gone, a service that is busy, and a refusal apart", async () => {
    const [keys, { phone }] = [newKeys(), browser()];
    const send = (f: typeof fetch) => sendPush(keys, phone, "done", f);
    expect(await send(answer(410))).toMatchObject({ gone: true });
    expect(await send(answer(400, '{"reason":"VapidPkHashMismatch"}'))).toMatchObject({ gone: true });
    expect(await send(answer(429, "slow", { "retry-after": "90" }))).toEqual({ ok: false, retry: true, after: 90_000, why: "the push service answered 429: slow" });
    expect(await send(answer(503))).toMatchObject({ retry: true });
    expect(await send(answer(403, '{"reason":"BadJwtToken"}'))).toEqual({ ok: false, why: 'the push service answered 403: {"reason":"BadJwtToken"}' });
    expect(await send(answer(302, "", { location: "http://127.0.0.1/" })), "never follows").toMatchObject({ ok: false });
    expect(await send(async () => Promise.reject(Object.assign(new TypeError("fetch failed"), { cause: { code: "ENOTFOUND" } })))).toEqual({ ok: false, retry: true, why: "the push service could not be reached (ENOTFOUND)" });
  });

  it("takes only the push services of browsers", () => {
    const at = (endpoint: string) => () => readPhone(browser(endpoint).subscription);
    for (const ok of ["https://fcm.googleapis.com/fcm/send/a", "https://web.push.apple.com/a", "https://updates.push.services.mozilla.com/wpush/v2/a", "https://db5p.notify.windows.com/w/?token=a"]) expect(at(ok)().endpoint).toBe(ok);
    for (const no of ["http://fcm.googleapis.com/a", "https://fcm.googleapis.com:8443/a", "https://u:p@fcm.googleapis.com/a", "nonsense"]) expect(at(no), no).toThrow("not usable");
    for (const no of ["https://127.0.0.1/a", "https://fcm.googleapis.com.evil.example/a", "https://evilpush.apple.com/a", "https://evil.example/web.push.apple.com"]) expect(at(no), no).toThrow("does not know");
    expect(() => readPhone({ endpoint: "https://fcm.googleapis.com/a", keys: { p256dh: "AAAA", auth: "AAAA" } })).toThrow("push keys");
    expect(() => readPhone(null)).toThrow();
  });
});
