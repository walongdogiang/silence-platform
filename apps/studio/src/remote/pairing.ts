// Pairing the phone (T-015.2): the token comes from the pairing link's fragment (`#k=<token>`, never sent to
// a server or proxy log) or is pasted (the whole link or the bare code). Kept in this origin's localStorage.

const KEY = "silence.remote.token";
/** Tokens are 32 random bytes in base64url (core `RemoteServer.set`). */
const TOKEN = /^[A-Za-z0-9_-]{20,128}$/;

/** The token in a pasted link, a `#k=…` fragment or a bare code; null when there is none. */
export function parseToken(input: string): string | null {
  const s = input.trim();
  if (!s) return null;
  const hash = s.includes("#") ? s.slice(s.indexOf("#") + 1) : s;
  const m = /(?:^|&)k=([^&]+)/.exec(hash);
  const raw = m ? safeDecode(m[1]!) : s;
  return raw && TOKEN.test(raw) ? raw : null;
}

function safeDecode(v: string): string {
  try {
    return decodeURIComponent(v);
  } catch {
    return "";
  }
}

export interface TokenStore {
  getItem(k: string): string | null;
  setItem(k: string, v: string): void;
  removeItem(k: string): void;
}

export function loadToken(store: TokenStore): string | null {
  const t = store.getItem(KEY);
  return t && TOKEN.test(t) ? t : null;
}

export function saveToken(store: TokenStore, token: string): void {
  store.setItem(KEY, token);
}

export function forgetToken(store: TokenStore): void {
  store.removeItem(KEY);
}

/** WebSocket URL on the page's own host: wss behind `tailscale serve` (https), ws on 127.0.0.1. */
export function rpcUrl(loc: { protocol: string; host: string }): string {
  return `${loc.protocol === "https:" ? "wss" : "ws"}://${loc.host}/rpc`;
}
