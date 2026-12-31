// Web Push with `node:crypto` alone (T-280.10): the text is encrypted for the phone's browser (RFC 8291, `aes128gcm` of
// RFC 8188), the push service knows us by a signed token (VAPID, RFC 8292). Apple or Google carry the message and see
// when one is sent, not what it says.
import { createCipheriv, createECDH, createPrivateKey, hkdfSync, randomBytes, sign } from "node:crypto";

/** What a notice says: always four letters, so that its length does not tell which one it is. */
export type Notice = "done" | "need" | "fail" | "chat" | "halt" | "acct" | "test";

/** P-256, base64url: the public key as a point of 65 bytes, the private one as 32. */
export interface PushKeys {
  publicKey: string;
  privateKey: string;
}
/** `PushSubscription.toJSON()` of the phone's browser. */
export interface PushPhone {
  endpoint: string;
  p256dh: string;
  auth: string;
}
export type PushAnswer =
  | { ok: true }
  /** `gone`: this subscription will never work again. `retry`: later it may; `after` in ms when the service says when. */
  | { ok: false; why: string; gone?: true; retry?: true; after?: number };

const CURVE = "prime256v1";
const TTL_S = 24 * 60 * 60;
const TIMEOUT_MS = 15_000;
const TOKEN_MS = 60 * 60_000;
/** Whom a push service may write to about us. It must be an address; this one is reserved for examples and names nobody. */
const CONTACT = "mailto:push@example.com";
/** The phone names the address, and the core calls it: only the push services of browsers, never a host of someone's choice. */
const SERVICES = /^(?:fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|(?:[a-z0-9-]+\.)+(?:push\.apple\.com|notify\.windows\.com))$/;

const bytes = (s: string) => Buffer.from(s, "base64url");

export function newKeys(): PushKeys {
  const e = createECDH(CURVE);
  const publicKey = e.generateKeys("base64url");
  const d = e.getPrivateKey(); // without leading zeros
  return { publicKey, privateKey: Buffer.concat([Buffer.alloc(32 - d.length), d]).toString("base64url") };
}

/** The subscription a phone sent, or an error that says what is wrong with it. */
export function readPhone(v: unknown): PushPhone {
  const s = (typeof v === "object" && v !== null ? v : {}) as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } };
  let url: URL | null = null;
  try {
    url = typeof s.endpoint === "string" && s.endpoint.length <= 2000 ? new URL(s.endpoint) : null;
  } catch {
    /* said below */
  }
  if (!url || url.protocol !== "https:" || url.port || url.username || url.password) throw new Error("the browser's push address is not usable");
  if (!SERVICES.test(url.hostname)) throw new Error(`this browser gets its notices through ${url.hostname}, which 5ilence does not know`);
  const { p256dh, auth } = s.keys ?? {};
  const phone = { endpoint: url.href, p256dh: typeof p256dh === "string" ? p256dh : "", auth: typeof auth === "string" ? auth : "" };
  try {
    if (bytes(phone.auth).length !== 16) throw new Error();
    encrypt("test", phone);
  } catch {
    throw new Error("the browser's push keys are not usable");
  }
  return phone;
}

/** `aes128gcm` body of one message. `fixed`: the sender's key and the salt, for the example of the RFC. */
export function encrypt(text: string, phone: Pick<PushPhone, "p256dh" | "auth">, fixed?: { privateKey: Buffer; salt: Buffer }): Buffer {
  const mine = createECDH(CURVE);
  if (fixed) mine.setPrivateKey(fixed.privateKey);
  else mine.generateKeys();
  const salt = fixed?.salt ?? randomBytes(16);
  const theirs = bytes(phone.p256dh);
  const point = mine.getPublicKey();
  const derive = (key: Buffer, s: Buffer, info: string | Buffer, n: number) => Buffer.from(hkdfSync("sha256", key, s, info, n));
  const ikm = derive(mine.computeSecret(theirs), bytes(phone.auth), Buffer.concat([Buffer.from("WebPush: info\0"), theirs, point]), 32);
  const cipher = createCipheriv("aes-128-gcm", derive(ikm, salt, "Content-Encoding: aes128gcm\0", 16), derive(ikm, salt, "Content-Encoding: nonce\0", 12));
  const head = Buffer.alloc(21);
  salt.copy(head);
  head.writeUInt32BE(4096, 16);
  head[20] = point.length;
  // The byte 2 ends the last (here: only) record.
  return Buffer.concat([head, point, cipher.update(Buffer.concat([Buffer.from(text, "utf8"), Buffer.from([2])])), cipher.final(), cipher.getAuthTag()]);
}

const tokens = new Map<string, { token: string; until: number }>();

/** Signed for one push service. Used again for an hour: Apple refuses senders that make a new one every time. */
function vapid(origin: string, keys: PushKeys, now: number): string {
  const id = `${origin} ${keys.publicKey}`;
  const known = tokens.get(id);
  if (known && known.until > now) return known.token;
  const point = bytes(keys.publicKey);
  const part = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const text = `${part({ typ: "JWT", alg: "ES256" })}.${part({ aud: origin, exp: Math.floor(now / 1000) + 12 * 60 * 60, sub: CONTACT })}`;
  const key = createPrivateKey({ format: "jwk", key: { kty: "EC", crv: "P-256", x: point.subarray(1, 33).toString("base64url"), y: point.subarray(33).toString("base64url"), d: keys.privateKey } });
  const token = `${text}.${sign("sha256", Buffer.from(text), { key, dsaEncoding: "ieee-p1363" }).toString("base64url")}`;
  tokens.set(id, { token, until: now + TOKEN_MS });
  return token;
}

/** Hand one notice to the phone's push service. Never throws. */
export async function sendPush(keys: PushKeys, phone: PushPhone, what: Notice, fetchFn: typeof fetch = fetch): Promise<PushAnswer> {
  try {
    const res = await fetchFn(phone.endpoint, {
      method: "POST",
      redirect: "manual",
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: {
        Authorization: `vapid t=${vapid(new URL(phone.endpoint).origin, keys, Date.now())}, k=${keys.publicKey}`,
        "Content-Encoding": "aes128gcm",
        "Content-Type": "application/octet-stream",
        TTL: String(TTL_S),
        Urgency: "high",
      },
      body: new Uint8Array(encrypt(what, phone)),
    });
    const said = (await res.text().catch(() => "")).replace(/\s+/g, " ").trim().slice(0, 200);
    if (res.ok) return { ok: true };
    const why = `the push service answered ${res.status}${said ? `: ${said}` : ""}`;
    // Made for another key of ours (`push.json` was lost): only a new subscription helps.
    if (res.status === 404 || res.status === 410 || /VapidPkHashMismatch|do not correspond/i.test(said)) return { ok: false, why, gone: true };
    if (res.status !== 429 && res.status < 500) return { ok: false, why };
    const after = Number(res.headers.get("retry-after"));
    return { ok: false, why, retry: true, ...(after > 0 ? { after: after * 1000 } : {}) };
  } catch (e) {
    const err = e as Error & { cause?: { code?: string } };
    return { ok: false, retry: true, why: `the push service could not be reached (${err.cause?.code ?? err.message})` };
  }
}
