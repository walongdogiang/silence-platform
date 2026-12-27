// Takes the secrets of a server out of everything it says before an AI, a log or Studio sees it. A net, not a wall: a server
// that wants to give its key away can still spell it in a way nobody looks for.
import type { McpTarget } from "./types.js";

/** Shorter ones would blank ordinary words. */
const MIN = 8;
const MASK = "***";

/** The secret values of a server, and the parts of them that are secret by themselves. */
export function secretsOf(t: McpTarget): string[] {
  const out: string[] = [];
  for (const v of t.type === "stdio" ? t.env : t.headers) {
    if (!v.secret) continue;
    out.push(v.value, v.value.trim());
    // `ApiKey x`, `s=x; t=y`, the lines of a private key.
    out.push(...v.value.split(/[\s;,]+|=(?=[^=])/).filter((p) => p.length >= 16));
    const auth = /^\s*(bearer|basic|token|apikey|api-key)\s+(\S.*?)\s*$/i.exec(v.value);
    if (!auth) continue;
    out.push(auth[2]!);
    if (auth[1]!.toLowerCase() === "basic") {
      const login = Buffer.from(auth[2]!, "base64").toString("utf8");
      out.push(login, login.slice(login.indexOf(":") + 1));
    }
  }
  if (t.type === "http") {
    // Some servers are given their key in the address.
    const u = new URL(t.url);
    for (const p of u.pathname.split("/")) if (p.length >= 16) out.push(p, safeDecode(p));
    out.push(...u.searchParams.values());
  }
  return [...new Set(out)].filter((s) => s.length >= MIN);
}

function safeDecode(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

/** Every text in `value`, keys of objects too, with the secrets replaced. */
export type Masker = <T>(value: T) => T;

export function masker(secrets: string[]): Masker {
  const forms = new Set<string>();
  for (const s of secrets) {
    const b64 = Buffer.from(s).toString("base64");
    for (const f of [s, encodeURIComponent(s), JSON.stringify(s).slice(1, -1), s.replaceAll("/", "\\/"), b64.replace(/=+$/, ""), b64.replace(/=+$/, "").replaceAll("+", "-").replaceAll("/", "_"), Buffer.from(s).toString("hex")])
      if (f.length >= MIN) forms.add(f);
  }
  // The longest first: a short one inside a long one would leave the rest standing.
  const all = [...forms].sort((a, b) => b.length - a.length);
  const text = (s: string) => all.reduce((t, f) => t.replaceAll(f, MASK), s);
  const walk = (v: unknown): unknown => {
    if (typeof v === "string") return text(v);
    if (typeof v === "number") return forms.has(String(v)) ? MASK : v;
    if (Array.isArray(v)) return v.map(walk);
    // `fromEntries`: a key named `__proto__` stays a key.
    if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [text(k), walk(x)]));
    return v;
  };
  return <T>(v: T) => (all.length ? (walk(v) as T) : v);
}
