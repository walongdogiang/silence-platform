// Pairing the phone (T-345): it makes a key of its own, asks the computer to let that key in, and shows the number that the
// computer shows too; the user presses Allow there, once. The key is kept in this origin's localStorage.

const KEY = "silence.remote.key";
/** Before T-327.8: the pairing code itself, for good. A page of that time which is still open removes this one when it is refused, so not `KEY`. */
const OLD_TOKEN = "silence.remote.token";
/** Before T-345: a code on its way. */
const OLD_PENDING = "silence.remote.pairing";
/** The key that asks to be let in. Kept, so that a page loaded again goes on with the same question, and an answer that got lost is heard. */
const ASKING = "silence.remote.asking";
/** The computer let this phone go: said until it is paired again. */
const REFUSED = "silence.remote.refused";
/** 32 random bytes in base64url (core `api/remote.ts`). */
const SECRET = /^[A-Za-z0-9_-]{43}$/;

export interface Store {
  getItem(k: string): string | null;
  setItem(k: string, v: string): void;
  removeItem(k: string): void;
}

const secret = (store: Store, name: string): string | null => {
  const t = store.getItem(name);
  return t && SECRET.test(t) ? t : null;
};

export const loadKey = (store: Store): string | null => secret(store, KEY);

/** `refused`: by the computer, not unpaired by the user. Then another page may have paired meanwhile: that key stays, and is the answer. */
export function forgetKey(store: Store, key: string, refused: boolean): string | null {
  const now = loadKey(store);
  if (refused && now && now !== key) return now;
  store.removeItem(KEY);
  if (refused) store.setItem(REFUSED, "1");
  else store.removeItem(ASKING); // or it would pair again by itself
  return null;
}

export const wasRefused = (store: Store): boolean => store.getItem(REFUSED) !== null;

/** What older versions of this app have left. */
export function dropOld(store: Store): void {
  store.removeItem(OLD_PENDING);
  if (store.getItem(OLD_TOKEN) === null) return;
  store.removeItem(OLD_TOKEN);
  if (!loadKey(store)) store.setItem(REFUSED, "1");
}

/** 32 random bytes in base64url. */
function newKey(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export type PhoneKind = "iphone" | "ipad" | "android" | "other";

/** Only for the words on the computer. An iPad says it is a Mac, but has a touch screen. */
export function phoneKind(ua: string, touchPoints: number): PhoneKind {
  if (/iPhone|iPod/.test(ua)) return "iphone";
  if (/iPad/.test(ua) || (/Macintosh/.test(ua) && touchPoints > 1)) return "ipad";
  return /Android/.test(ua) ? "android" : "other";
}

/** `closed`: the computer lets no phone ask now; `busy`: another one is asking; `denied`: by the user; `expired`: nobody pressed Allow. */
export type AskRefusal = "closed" | "busy" | "denied" | "expired";
const REASONS: ReadonlySet<unknown> = new Set<AskRefusal>(["closed", "busy", "denied", "expired"]);

/** The core's answer. Throws when there was none. */
async function send(body: object, post: typeof fetch): Promise<{ status: number; said: { ok?: unknown; reason?: unknown; number?: unknown } }> {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), 15_000);
  try {
    const r = await post("/pair", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), cache: "no-store", signal: stop.signal });
    // Anything else is not the core's word: a proxy in front of a core that is off answers 502 by itself.
    if (r.status !== 200 && r.status !== 202 && r.status !== 403) throw new Error(`status ${r.status}`);
    return { status: r.status, said: ((await r.json()) ?? {}) as object };
  } finally {
    clearTimeout(timer);
  }
}

/** Is there a question of this phone that was not answered yet? */
export const isAsking = (store: Store): boolean => secret(store, ASKING) !== null;

/** Ask, or ask again, always with the same key. Throws when the computer did not answer: then the next try goes on with it. */
export async function ask(store: Store, device: PhoneKind, post: typeof fetch = fetch): Promise<{ key: string } | { number: number } | { refused: AskRefusal }> {
  const key = secret(store, ASKING) ?? newKey();
  store.setItem(ASKING, key);
  const { status, said } = await send({ key, ask: true, device }, post);
  if (status === 202 && typeof said.number === "number") return { number: said.number };
  const refused = status === 403 && REASONS.has(said.reason) ? (said.reason as AskRefusal) : null;
  if (!refused && !(status === 200 && said.ok === true)) throw new Error("not the core's answer");
  if (secret(store, ASKING) === key) store.removeItem(ASKING);
  if (refused) return { refused };
  return { key: keep(store, key) };
}

/** The user gave up: the next phone need not wait for this one's time to run out. The key when Allow was faster. */
export async function cancelAsking(store: Store, post: typeof fetch = fetch): Promise<string | null> {
  const key = secret(store, ASKING);
  store.removeItem(ASKING);
  if (!key) return null;
  const r = await send({ key, cancel: true }, post).catch(() => null);
  if (r?.said.ok !== true) return null;
  return keep(store, key);
}

function keep(store: Store, key: string): string {
  store.setItem(KEY, key);
  store.removeItem(REFUSED);
  return key;
}

/** May this phone still come in? A browser does not say why a WebSocket failed. Throws when the computer did not answer. */
export async function mayConnect(key: string, post: typeof fetch = fetch): Promise<boolean> {
  const { status, said } = await send({ key }, post);
  if (status === 200 && said.ok === true) return true;
  if (status === 403 && said.reason === "unknown") return false;
  throw new Error("not the core's answer");
}

/** WebSocket URL on the page's own host: wss behind `tailscale serve` (https), ws on 127.0.0.1. */
export function rpcUrl(loc: { protocol: string; host: string }): string {
  return `${loc.protocol === "https:" ? "wss" : "ws"}://${loc.host}/rpc`;
}
