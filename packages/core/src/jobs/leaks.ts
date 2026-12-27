// Secrets in what is about to be pushed (T-280.6). A find stops the push, so this looks for shapes that are hardly ever
// anything else; the masks of the logs (`store/redact.ts`) take ordinary code such as `token: undefined` too. It is a net
// with holes: a password of words without a telling name goes through, and nobody can look into a zip file.
export interface Leak {
  /** What it looks like, for the user. Never the value. */
  kind: string;
  line: number;
  /** The value itself, to tell a new one from one that was there. Stays in the core. */
  value: string;
}

/** At the start of a word, or after a line break written as `\n` in code. */
const WORD = String.raw`(?:(?<![\w-])|(?<=\\[nrt]))`;
/**
 * `[kind, shape]`; the value is group 1, else the whole match. Every repeat has a limit: the AI writes these files, and an
 * open one overflows the stack of the regex engine on a line of megabytes.
 */
const SHAPES: Array<[string, RegExp]> = [
  ["private key", /Private-Lines: \d+\s{1,4}([A-Za-z0-9+/]{40,300})/g],
  // The same in base64, as Kubernetes and CI settings have it. Certificates and public keys begin like this too.
  ["private key", /LS0tLS1CRUdJTi(?!BDRVJU|BQVUJM)[A-Za-z0-9+/]{40,3000}/g],
  ["private key", /AGE-SECRET-KEY-1[A-Z0-9]{40,100}/g],
  ["Anthropic or OpenRouter key", /sk-(?:ant-[a-z]{1,20}\d{1,4}|or-v1)-[\w-]{16,300}/g],
  ["API key", new RegExp(String.raw`${WORD}sk-(?=[\w-]{0,200}[A-Z])(?=[\w-]{0,200}\d)[\w-]{20,300}`, "g")],
  ["GitHub token", /(?:gh[pousr]_[A-Za-z0-9]{20,300}|github_pat_[A-Za-z0-9_]{20,300})/g],
  ["AWS key", new RegExp(String.raw`${WORD}(?:AKIA|ASIA)[0-9A-Z]{16}(?![A-Za-z0-9])`, "g")],
  ["Google key", new RegExp(String.raw`(?:AIza[\w-]{35}|${WORD}ya29\.[\w-]{20,300}|GOCSPX-[\w-]{20,300})`, "g")],
  ["Slack token", /(?:xox[a-z]-[\w-]{10,300}|xapp-\d-[\w-]{10,300})/g],
  ["webhook address", /(?:hooks\.slack\.com\/services\/T\w{1,40}\/B\w{1,40}\/\w{1,80}|discord(?:app)?\.com\/api\/webhooks\/\d{1,40}\/[\w-]{30,300})/g],
  ["Stripe key", /(?:[sr]k_live_[A-Za-z0-9]{16,300}|whsec_[A-Za-z0-9+/]{24,300})/g],
  ["npm token", /npm_[A-Za-z0-9]{36}(?![A-Za-z0-9])/g],
  ["Hugging Face token", new RegExp(String.raw`${WORD}hf_[A-Za-z]{30,300}\b`, "g")],
  ["GitLab token", /glpat-[\w-]{20,300}/g],
  ["SendGrid key", new RegExp(String.raw`${WORD}SG\.[\w-]{16,300}\.[\w-]{16,300}`, "g")],
  ["Azure key", /(?:AccountKey|SharedAccessKey)=([A-Za-z0-9+/]{40,300}={0,2})/g],
  ["signed token (JWT)", /eyJ[\w-]{10,1000}\.eyJ[\w-]{10,2000}\.[\w-]{10,300}/g],
];
const BEGIN = /-----BEGIN [A-Z0-9 ]{0,40}PRIVATE KEY(?: BLOCK)?-----/g;
/** Characters of a private key; one of RSA-4096 has 3,200. */
const KEY_MAX = 8000;
/** `scheme://user:password@host`. */
const LOGIN = /\b[a-z][a-z0-9+.-]{1,20}:\/\/[^\s:@/"'`<>]{0,100}:([^\s@/"'`<>]{3,200})@[\w[]/gi;
/** `Authorization: Bearer …`. */
const HEADER = /\b(?:Bearer|Basic)\s{1,4}([A-Za-z0-9._~+/-]{16,2000}={0,2})/g;

/** A name that says its value is a secret; group 1 is the rest of the name. */
const NAME = String.raw`(?:api[_-]?key|access[_-]?key|private[_-]?key|account[_-]?key|secret|token|passw(?:or)?d|passphrase|credential|pwd|(?<=_)auth(?![a-z]))([\w-]{0,40})`;
/** Between a name and its value: `password: string = `, `API_KEY: &str = `, `Password { get; set; } = `. */
const TYPE = String.raw`(?:\s{0,5}:\s{0,5}&?(?:'static\s)?[A-Za-z][\w<>.[\]|?]{0,40}(?=\s{0,5}=)|\s{1,5}string(?=\s{0,5}=)|\s{0,5}\{[^{}\n]{0,60}\}(?=\s{0,5}=))?`;
/** `=`, `:`, `===`, `?? `, `, ` of a default, `(` of a call, or a `value` beside the name (XML, Kubernetes). */
const GIVES = String.raw`(?:\s{0,20}(?::=|=>|={1,3}|!={1,2}|\?\?=?|\|\|=?|[:,(]|\)\s{0,3}(?:\?\?|\|\||or|,))\s{0,20}|\s{1,40}value\s{0,3}[:=]\s{0,3})`;
const QUOTED = new RegExp(String.raw`${NAME}(?:\\{0,3}["'\x60])?\]?${TYPE}${GIVES}\\{0,3}(["'\x60])([^"'\x60\s\\]{8,2000})\\{0,3}\2`, "gi");
/** Inside a text: `"X-Api-Key: …"`, `"Server=x;Password=…;"`, `"…?access_token=…"`. */
const INSIDE = new RegExp(String.raw`["'\x60;?&][\w -]{0,40}?${NAME}\s{0,3}[:=]\s{0,3}([^\s;&"'\x60\\]{8,2000})(?=[;&"'\x60\\])`, "gi");
const TAG = new RegExp(String.raw`<[\w:.-]{0,40}?${NAME}>\s{0,20}([^<\s]{8,2000})\s{0,20}<\/`, "gi");
/** `DB_PASSWORD=…`, `password: …  # prod`. */
const PLAIN = new RegExp(String.raw`${NAME}["']?(?:[ \t]{0,20}[:=][ \t]{0,20}|\s{1,40}value[ \t]{0,3}:[ \t]{0,3})([^\s"'\x60;,(){}\[\]<>]{8,2000})(?=[\s;]|$)`, "gi");
/** What follows the telling word makes it a name for something else: `tokenHash`, `secretName`, `password_url`. */
const OTHER = /^(?:key|user|host|sub|base|hash|digest|sha\d*|uuid|guid|ids?|name|type|url|uri|path|file|count|limit|length|size|version|field|param|header|prefix|suffix|label|hint|text|title|kind|regex|pattern)*(?<!key|user|host|sub|base)$/i;
/** By its last word: `API_KEY_ANDROID` does not end in `id`. */
export const isOther = (rest: string): boolean => {
  const word = rest.split(/[^A-Za-z0-9]+|(?<=[a-z0-9])(?=[A-Z])/).filter(Boolean).at(-1);
  return word !== undefined && OTHER.test(word);
};
/** Files in which a value stands without quotes. In code the same line is a variable. */
const SETTINGS = /(?:^|\/)(?:\.env[^/]*|\.npmrc|\.pypirc|\.netrc|credentials|dockerfile[^/]*|[^/]*\.(?:env|ini|cfg|conf|config|properties|ya?ml|toml|tfvars|txt|md|sh|bash|bat|cmd))$/i;

/** Looks made by a machine or typed as a password: not a name such as `app-tls-2027` or `getTokenFromStorage2`. */
export function random(value: string): boolean {
  if (!/[a-z]/i.test(value) || !/\d/.test(value) || value.includes("://")) return false;
  if (/[!@#$%^&*?~]/.test(value)) return true;
  const mixed = (part: string) => part.length >= 10 && /[a-z]/i.test(part) && /\d/.test(part) && !/^[a-z]+\d$/i.test(part) && new Set(part).size >= 5;
  if (value.split(/[-_.:/+=]+/).some(mixed)) return true;
  // One long run with `+` and `/` in it, and hardly a word.
  return value.length >= 24 && /[a-z]/.test(value) && /[A-Z]/.test(value) && value.replace(/[A-Za-z][a-z]{2,}/g, "").length * 2 > value.length;
}
/** Nothing, a variable, a word for one, or the version of a package (`"auth-token": "^5.0.0-beta.3"`). */
export const placeholder = (value: string): boolean =>
  /^\$|^[\^~v]?\d{1,4}\.\d{1,4}\.\d|\$[{(]|[<>{}]|%\w+%|^(?:\*+|\.+)$|x{4}|\*{3}|your[-_]|example|changeme|placeholder|^(?:pass(?:word)?|pwd|pw|secret|token|test|user|postgres|root|admin|guest|foo|bar)\d{0,4}$/i.test(value);

/** Whether `findLeaks` reads a file by the rules of settings: the same text can hold more there. */
export const isSettings = (file: string): boolean => SETTINGS.test(file);

interface Hit extends Omit<Leak, "line"> {
  /** Where the match begins, and where the value does. */
  from: number;
  at: number;
}

/** All at once: `findLeaks` for a text of any length. */
export function hitsIn(text: string, settings: boolean): Hit[] {
  const taken = new Uint8Array(text.length);
  const found: Hit[] = [];
  const add = (kind: string, from: number, at: number, raw: string, value = raw) => {
    if (taken[at] || taken[at + raw.length - 1]) return; // one value, two shapes
    taken.fill(1, at, at + raw.length);
    found.push({ kind, from, at, value });
  };
  for (const m of text.matchAll(BEGIN)) {
    const start = m.index + m[0].length;
    const end = text.indexOf("-----", start);
    const body = text.slice(start, Math.min(end < 0 ? text.length : end, start + KEY_MAX));
    // The whole key: the first line of an unencrypted OpenSSH key is the same in all of them.
    if (/[A-Za-z0-9+/]{40}/.test(body)) add("private key", m.index, start, body, body.replace(/\\+[nr]|[^A-Za-z0-9+/=]/g, ""));
  }
  const last = (m: RegExpExecArray, value: string) => m.index + m[0].lastIndexOf(value);
  for (const [kind, re] of SHAPES) for (const m of text.matchAll(re)) if (!m[0].includes("EXAMPLE")) add(kind, m.index, last(m, m[1] ?? m[0]), m[1] ?? m[0]);
  for (const m of text.matchAll(LOGIN)) if (!placeholder(m[1]!)) add("login in an address", m.index, last(m, m[1]!), m[1]!);
  for (const m of text.matchAll(HEADER)) if (!placeholder(m[1]!) && random(m[1]!)) add("password or key", m.index, last(m, m[1]!), m[1]!);
  for (const [re, group] of [[QUOTED, 3], [INSIDE, 2], [TAG, 2], ...(settings ? [[PLAIN, 2] as const] : [])] as const) {
    for (const m of text.matchAll(re)) {
      const value = m[group]!;
      if (!isOther(m[1] ?? "") && !placeholder(value) && random(value)) add("password or key", m.index, last(m, value), value);
    }
  }
  return found.sort((a, b) => a.at - b.at);
}

/** Characters looked at in one go, and how far a piece reaches into the next: no shape is longer. */
const PIECE = 64 * 1024;
const OVERLAP = 16 * 1024;
/** Of one text. A file with more is no file to look through one by one. */
const MAX = 5000;

/**
 * Secrets in a text of any length, with pauses: the core serves every chat meanwhile. `null`: past `until` (epoch ms), or
 * too many of them. What was not read is not known to be clean.
 */
export async function findLeaks(text: string, settings: boolean, until = Infinity): Promise<Leak[] | null> {
  const out: Leak[] = [];
  let [lines, counted] = [1, 0];
  for (let at = 0; at === 0 || at < text.length; at += PIECE) {
    await new Promise((r) => setImmediate(r));
    if (Date.now() > until) return null;
    for (const h of hitsIn(text.slice(at, at + PIECE + OVERLAP), settings)) {
      if (h.from >= PIECE) continue; // the next piece has it from its start
      for (let i = text.indexOf("\n", counted); i >= 0 && i < at + h.at; i = text.indexOf("\n", i + 1)) (lines++, (counted = i + 1));
      out.push({ kind: h.kind, line: lines, value: h.value });
    }
    if (out.length > MAX) return null;
  }
  return out;
}

/** The text of a file. PowerShell writes UTF-16: every other byte is zero there. */
export function textOf(bytes: Buffer): string {
  return bytes.includes(0) ? bytes.toString("latin1").replaceAll("\0", "") : bytes.toString("utf8");
}

/**
 * A name that says the whole file is a secret nobody could find in it: settings with short passwords, keys that are not
 * text. Fewer than the names the AI may not read (`secret_patterns`): `src/secrets.ts` is code, and what is in a `.pem` or
 * `.npmrc` is read.
 */
const SECRET_FILE = /(?:^|\/)(?:\.env(?:\.(?!(?:example|sample|template|dist|defaults?)$)[^/]*)?|[^/]*\.(?:key|pfx|p12|jks|keystore|kdbx)|id_(?:rsa|dsa|ecdsa|ed25519)|\.netrc|\.pypirc|\.git-credentials|\.htpasswd|credentials\.json|\.aws\/credentials)$/i;
export const secretFile = (file: string): boolean => SECRET_FILE.test(file);
