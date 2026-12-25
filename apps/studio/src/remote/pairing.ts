// Pairing the phone (T-015.2, T-327.8): a code from Studio, which works once and for 10 minutes, is traded for a key of this
// phone's own. The code comes from the pairing link's fragment (`#k=<code>`, never sent to a server or proxy log) or is
// pasted (the whole link or the bare code). The key is kept in this origin's localStorage.

const KEY = "silence.remote.key";
/** Before T-327.8: the code itself, for good. A page of that time which is still open removes this one when it is refused, so not `KEY`. */
const OLD_TOKEN = "silence.remote.token";
const PENDING = "silence.remote.pairing";
/** The computer let this phone go: said until it is paired again. */
const REFUSED = "silence.remote.refused";
/** Codes and keys are 32 random bytes in base64url (core `api/remote.ts`). */
const SECRET = /^[A-Za-z0-9_-]{43}$/;
/** The core's `PAIR_CODE_MS`. */
const CODE_MS = 10 * 60_000;

/** The code in a pasted link, a `#k=…` fragment or a bare code; null when there is none. */
export function parseCode(input: string): string | null {
  const s = input.trim();
  if (!s) return null;
  const hash = s.includes("#") ? s.slice(s.indexOf("#") + 1) : s;
  const m = /(?:^|&)k=([^&]+)/.exec(hash);
  const raw = m ? safeDecode(m[1]!) : s;
  return raw && SECRET.test(raw) ? raw : null;
}

function safeDecode(v: string): string {
  try {
    return decodeURIComponent(v);
  } catch {
    return "";
  }
}

export interface Store {
  getItem(k: string): string | null;
  setItem(k: string, v: string): void;
  removeItem(k: string): void;
}

export function loadKey(store: Store): string | null {
  const t = store.getItem(KEY);
  return t && SECRET.test(t) ? t : null;
}

/** `refused`: by the computer, not unpaired by the user. Then another page may have paired meanwhile: that key stays, and is the answer. */
export function forgetKey(store: Store, key: string, refused: boolean): string | null {
  const now = loadKey(store);
  if (refused && now && now !== key) return now;
  store.removeItem(KEY);
  if (refused) store.setItem(REFUSED, "1");
  else store.removeItem(PENDING); // or it would pair again by itself
  return null;
}

export const wasRefused = (store: Store): boolean => store.getItem(REFUSED) !== null;

/** A phone paired with a code of the time when it never ended. */
export function dropOldToken(store: Store): void {
  if (store.getItem(OLD_TOKEN) === null) return;
  store.removeItem(OLD_TOKEN);
  if (!loadKey(store)) store.setItem(REFUSED, "1");
}

/** 32 random bytes in base64url. */
function newKey(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

interface Pending {
  code: string;
  key: string;
  at: number;
}

function pending(store: Store): Pending | null {
  try {
    const p = JSON.parse(store.getItem(PENDING) ?? "null") as Pending | null;
    if (p && SECRET.test(p.code) && SECRET.test(p.key)) return p;
  } catch {
    /* as if there were none */
  }
  return null;
}

/**
 * The code the computer has not answered yet, also after the page was loaded again; however old, for it may know the key already.
 * `left`: how long the code may still work at most.
 */
export function pendingCode(store: Store): { code: string; left: number } | null {
  const p = pending(store);
  return p && { code: p.code, left: p.at + CODE_MS - Date.now() };
}

/**
 * Keep the code, and with it the key it is going to be traded for: when the computer's answer gets lost, the next try sends the
 * same key, which the computer then knows already.
 */
export function keepCode(store: Store, code: string): Pending {
  const old = pending(store);
  if (old?.code === code) return old;
  const p = { code, key: newKey(), at: Date.now() };
  store.setItem(PENDING, JSON.stringify(p));
  return p;
}

/** `unknown`: a newer code was made, or 5ilence was restarted. */
export type PairRefusal = "unknown" | "expired" | "used";

/** The core's yes (null) or no. Throws when there was no answer. */
async function ask(body: { code?: string; key: string }, post: typeof fetch): Promise<PairRefusal | null> {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), 15_000);
  try {
    const r = await post("/pair", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), cache: "no-store", signal: stop.signal });
    // Anything else is not the core's word: a proxy in front of a core that is off answers 502 by itself.
    if (r.status !== 200 && r.status !== 403) throw new Error(`status ${r.status}`);
    const said = (await r.json()) as { ok?: unknown; reason?: unknown };
    if (r.status === 200 && said.ok === true) return null;
    if (r.status === 403 && (said.reason === "unknown" || said.reason === "expired" || said.reason === "used")) return said.reason;
    throw new Error("not the core's answer");
  } finally {
    clearTimeout(timer);
  }
}

/** Trade the code for a key, kept from then on. Throws when the computer did not answer: the code is kept for another try. */
export async function pair(store: Store, code: string, post: typeof fetch = fetch): Promise<{ key: string } | { refused: PairRefusal }> {
  const { key } = keepCode(store, code);
  const refused = await ask({ code, key }, post);
  if (!refused) {
    store.setItem(KEY, key);
    store.removeItem(REFUSED);
  }
  if (pending(store)?.key === key) store.removeItem(PENDING); // not a newer one that came meanwhile
  return refused ? { refused } : { key };
}

/** May this phone still come in? A browser does not say why a WebSocket failed. Throws when the computer did not answer. */
export const mayConnect = async (key: string, post: typeof fetch = fetch): Promise<boolean> => (await ask({ key }, post)) === null;

/** WebSocket URL on the page's own host: wss behind `tailscale serve` (https), ws on 127.0.0.1. */
export function rpcUrl(loc: { protocol: string; host: string }): string {
  return `${loc.protocol === "https:" ? "wss" : "ws"}://${loc.host}/rpc`;
}
