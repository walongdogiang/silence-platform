// Secrets known by the name in front of them, by their place in an address, or by their prefix (T-293): `"password": "…"`,
// `AWS_SECRET_ACCESS_KEY=…`, `postgres://user:pass@…`, also inside JSON text whose quotes are escaped. Only what looks
// like a real value goes: logs hold a lot of code, and `password: getPassword()` must stay readable.
// A regex finds the name, a scan with a limit the value: no input makes a regex go over a long value again and again.

/** A word for a secret, in a name. */
export const KEY = String.raw`(?:api[_-]?key|access[_-]?key|private[_-]?key|account[_-]?key|secret|token(?!iz)|passw(?:or)?d|passphrase|credentials?|pwd|(?<![a-z])pass(?![a-z]))`;
/** A quote, as JSON inside JSON inside JSON writes it. */
const QUOTE = String.raw`\\{0,7}["'\x60]`;
const HEAD = new RegExp(String.raw`(?<name>${KEY}[\w-]{0,40})(?<nameQuote>${QUOTE}\]?)?\s{0,20}(?<sign>(?::\s{0,3})?(?:string|str)\s{0,3}=|(?:=>|={2,3})(?=\s|${QUOTE})|:=|=|:)(?<gap>\s{0,20})(?<quote>${QUOTE})?`, "gi");
const HAS_KEY = new RegExp(KEY, "i");
/** The name ends with the word (`DB_PASSWORD`, `clientSecret`): the value is the secret. `tokenType`, `passwordHint` hold something else. */
const EXACT = new RegExp(`${KEY}$`, "i");

const FIELD_NAME = new RegExp(String.raw`${KEY}[\w-]{0,40}$`, "i");

/** What stands directly behind a closing quote when the value goes on, also in JSON text. */
const GLUED = /^(?:\\{1,8}'|\\{0,7}"'|\w)/;

/** How much of a value is looked at to tell what it is. */
const LOOK = 1024;
const BARE = /(?:(?!\\{1,8}["'`nrt])[^\s"'`,;])*/y;
/** After `NAME=`: a comma or a semicolon may be part of the value. */
const BARE_ENV = /(?:(?!\\{1,8}["'`nrt])[^\s"'`])*/y;

/** Up to the last `@` of the word, else (the password has a `/` or a comma) up to the first one, or to the `…` of a cut text. Not a port, not IPv6. Some JSON has `\/` for `/`. */
const URL_LOGIN = /(\b[a-z][a-z0-9+.-]{1,20}:(?:\\{0,8}\/){2}[^\s:@/"'`[]{0,100}:)(?!\d{1,5}[/…])([^\s/"'`,\\]{1,200}(?=@)|[^\s"'`@…]{1,200}(?=[@…]))/gi;

/** In a web address an `@` after a `/` belongs to the path: `http://localhost:${port}/@vite/client`. */
const WEB = /^(?:https?|wss?|file):/i;

/** Keys whose prefix and length are proof. */
const SHAPES = [
  /\b(?:[srp]k_(?:live|test)|whsec)_[A-Za-z0-9]{16,}/g,
  /\bxox[a-z]-(?=[\w-]{0,99}\d)[\w-]{10,}/g,
  /\bxapp-\d-[\w-]{10,}/g,
  /\bglpat-(?=[\w.-]{0,99}\d)[\w.-]{20,}/g,
  /\b(?:npm|hf)_[A-Za-z0-9]{30,}/g,
  /\bSG\.[\w-]{16,99}\.[\w-]{16,}/g,
  /\bya29\.[\w-]{20,}/g,
  /\bAIza[\w-]{30,}/g,
  /\beyJ[\w-]{10,1024}\.[\w-]{10,}(?:\.[\w-]*)?/g,
];

/** The value is somewhere else: `$TOKEN`, `${{ secrets.TOKEN }}`, `%TOKEN%`, `<your-token>`, `****`. */
const REFS = [
  /^(?:\$\{{1,2}|\{\{)\s*[A-Za-z_$][A-Za-z_$.]*(?:\(\))?\s*\}{1,2}$/,
  /^\$(?:[Ee]nv:[A-Za-z_]\w*|[A-Z][A-Z_]*)$/,
  /^%[A-Za-z_]+%$/,
  /^<[A-Za-z][A-Za-z ._-]*>$/,
  /^(?:\*{3,}|x{3,}|\.{3,}|…+)$/i,
];

const CLOSE = String.raw`[\])},;]`;
const NAME = "[A-Za-z_$]+";
/** A name after a dot: `password`, `DB_PASSWORD`, not `Winter`. */
const FIELD = "(?:[a-z_$][A-Za-z_$]*|[A-Z][A-Z_]+)";
const TYPE = "(?:string|number|boolean|bigint|unknown|undefined|null|any|void|never|object|str|bytes|Buffer|Uint8Array|Promise|Array|Record|Map|Set|Option|String)";
/** Narrow, as a password may look like code: no digits in a name, and what a bracket opens it closes. */
const CODE = [
  // `getPassword()`, `this.store.read(id,`: names, small numbers, `"ENV_NAMES"` and `"base64"` between the brackets, no other text; nothing but a dot goes on after them.
  new RegExp(String.raw`^${NAME}(?:(?:\??\.|::)${NAME})*(?:<[A-Za-z<>[\]|,]*>)?\((?:["'\x60](?:[A-Z][A-Z_]*|hex|base64|base64url|utf-?8)["'\x60]|(?<![\w$])\d{1,3}(?![\w$])|\)(?![\w$])|[A-Za-z_$.,([\]{}?:;|>-])*$`),
  // `this.password`, `process.env.DB_PASSWORD`
  new RegExp(String.raw`^(?:this|self|process|config|env|props|state|opts|options|settings|args|params|req|request|res|ctx|input)(?:\??\.${FIELD})+${CLOSE}*$`),
  // `user.password,`
  new RegExp(String.raw`^[a-z_$][A-Za-z_$]*(?:\??\.${FIELD})+${CLOSE}+$`),
  // `string[]`, `Promise<string>;`
  new RegExp(String.raw`^${TYPE}(?:[[\]|<>,;:(){}&?]+${TYPE})*[[\]|<>,;:(){}&?]*$`),
];
/** `newPassword,` or `{accessToken}`: only a name of two words with one for a secret in it, any other word may be a password. */
const VARIABLE = new RegExp(String.raw`^\{?([a-z$]+(?:_[a-z]+|[A-Z][a-z]*)+)${CLOSE}+$`);

/** Longer than this is not looked at: no code. */
export const CODE_MAX = 200;

/** What stands before a value: a quote, `=` without spaces (a shell, a connection string), or anything else. */
export type Before = "quote" | "tight" | "loose";

/**
 * `value` (up to the next space, or what is in the quotes) is code that names the secret and does not hold it. Only
 * after `password: ` and `password = `: a password with a bracket in it is likelier in `PASSWORD=…` than a call.
 */
export function isCode(value: string, before: Before): boolean {
  if (value.length > CODE_MAX) return false;
  if (REFS.some((re) => re.test(before === "quote" ? value : value.replace(/[\]),;]+$/, "")))) return true;
  if (before !== "loose") return false;
  const variable = VARIABLE.exec(value);
  if (variable) return HAS_KEY.test(variable[1]!);
  // A call may go on behind the space: `getToken(user,`.
  return CODE.some((re) => re.test(value)) && (/[(,]$/.test(value) || value.split("(").length <= value.split(")").length);
}

const MASK = "[REDACTED]";
/** Short ones without a digit are common here (`"admin"`); a short `token` or `secret` is mostly something else. */
const PASSWORD = /(?:passw(?:or)?d|passphrase|pwd)$/i;
/** For names that hold something else than the secret: a path, a file name, `sha256(…)`, `parts[1]`. */
const PLAIN = /^(?:[A-Za-z]:|\.{1,2}|~)?[\\/]|\.[a-z]{1,4}$|^[A-Za-z_$][\w$.]*[([]/;
const mixed = (s: string) => /\d/.test(s) && /[A-Za-z]/.test(s);
/**
 * A sentence, a variable (`$PASS`, `{password}`, `%s`, `[password]`), a rule (`required|min:8`), an address, a regex, a path,
 * a call, or a word that says "put yours here". Whole shapes, never one sign: a random password has `|`, `(` and `{` too.
 */
const ELSEWHERE = new RegExp(
  [
    String.raw`\s|:\/\/|\(\?[:=!<]|your[-_]|example|changeme|placeholder`,
    String.raw`^\$[A-Za-z_(]|\{[\w$.-]*\}|<[^>]*>|^%[A-Za-z_]\w*%?$|^\[[\w.-]*\]$`,
    String.raw`^[a-z_]+(?::[\w,]+)?\|[\w|:,]+$`,
    String.raw`^(?:[A-Za-z]:|\.{1,2}|~)?[\\/]|\.[a-z]{1,4}$|^[A-Za-z_$][\w$.]*(?:\([^()]*\)|\[[^[\]]*\])`,
  ].join("|"),
  "i",
);

interface Head {
  /** From the word for the secret on: `PASS` of `DB_PASS`. */
  name: string;
  /** The word is the start of the name: `PASS`, not `DB_PASS`. */
  alone: boolean;
  sign: string;
  before: Before;
  /** `DB_PASS=…` or `DB_PASS="…"`, as a shell or a `.env` file has it. */
  env: boolean;
}

function looksSecret({ name, alone, sign, before, env }: Head, value: string): boolean {
  // Masked before; what follows directly is the rest of the value (it had a comma or a quote).
  if (value.startsWith(MASK)) return value.length > MASK.length && (env || /^\w/.test(value.slice(MASK.length)));
  const quoted = before === "quote";
  const exact = EXACT.test(name);
  if (/\s/.test(value)) {
    if (!exact) return false;
    // A sentence, unless one of its words could be a password. Nobody writes one in `DB_PASS="…"`.
    return env ? value.length >= 8 : mixed(value) && value.split(/\s+/).some((w) => w.length >= 4 && mixed(w));
  }
  // `PWD=/home/me/x1`, `--- PASS: TestLogin1` of a test run.
  if (!quoted && ((/^pwd$/i.test(name) && PLAIN.test(value)) || (alone && name === "PASS" && sign === ":"))) return false;
  let secret: boolean;
  // Compared with (`token === "undefined"`), an option of `fetch`, an address: a word is no secret there.
  if (quoted && (/^==/.test(sign) || /^credentials?$/i.test(name) || /^\/[a-z/-]+$/.test(value))) secret = value.length >= 8 && mixed(value);
  else if (exact && quoted) secret = value.length >= 8 || (value.length >= 4 && (/\d/.test(value) || (PASSWORD.test(name) && !/^(?:string|text|none|null|true|false)$/i.test(value))));
  else if (exact && env) secret = value.length >= 6;
  else secret = value.length >= 8 && mixed(value) && (exact || !PLAIN.test(value));
  return secret && !isCode(value, before);
}

/**
 * Narrower than `looksSecret`, for `holdsSecret`: only `"password": "…"` and `DB_PASS=…`, and only values that are hardly
 * ever a word, a label (`"password": "Password"`), a path or the name of something else.
 */
function surelySecret(head: Head, value: string): boolean {
  if ((head.before !== "quote" && !head.env) || !EXACT.test(head.name) || !looksSecret(head, value)) return false;
  if (ELSEWHERE.test(value) || WORD_FOR_ONE.test(value)) return false;
  // A short `token` or `secret`, or one of letters only, is mostly the name of one; people choose passwords.
  if (!/pass|pwd/i.test(head.name)) return value.length >= 16 && mixed(value);
  return value.length >= 6 && (mixed(value) || /[A-Za-z][@#$%^&*!+=~?]+[A-Za-z]/.test(value) || /^(?!.*password)[A-Za-z]{16,}$/i.test(value));
}

/** Only a word for a password, as in a sentence about `user:pass@` addresses, or an id: `db_password`, `#password2`. */
const WORD_FOR_ONE = /^(?:p|pw|pwd|pass|passw(?:or)?d|(?:my|your)-?pass(?:word)?|secret|token|pat|x-oauth-basic|[#.]?(?:[a-z]+[_.-])*password(?:[_.-][a-z]+)*[_.-]?\d{0,3})$/i;

/** Where the value that starts at `at` ends: at its own closing quote, or with the line when that is cut off. */
function quotedEnd(text: string, at: number, quote: string, limit: number): number {
  const part = text.slice(at, limit);
  let close = part.indexOf(quote);
  while (close > 0 && part[close - 1] === "\\") close = part.indexOf(quote, close + 1); // inside the value, escaped once more
  const value = close < 0 ? part : part.slice(0, close);
  const line = value.search(/[\r\n]/);
  return at + (line < 0 ? value.length : line);
}

function bareEnd(text: string, at: number, re: RegExp): number {
  re.lastIndex = 0;
  return at + re.exec(text.slice(at, at + LOOK))![0].length;
}

/** `quotedOnly`: only named values in quotes. Every line stays a line: `phoneDiff` counts them. */
export function redactNamed(text: string, quotedOnly = false): string {
  if (quotedOnly) return redactValues(text, true);
  let out = text;
  for (const re of SHAPES) out = out.replace(re, "[REDACTED]");
  return redactValues(redactLogins(out, () => true), false);
}

function redactLogins(text: string, isSecret: (pass: string, head: string) => boolean): string {
  return text.replace(URL_LOGIN, (m: string, head: string, pass: string) => (REFS.some((re) => re.test(pass)) || (WEB.test(head) && /[/\\]/.test(pass)) || !isSecret(pass, head) ? m : `${head}[REDACTED]`));
}

/**
 * Whether `text` holds a secret that `redactNamed` knows, without the ones that may be something else: for a text that
 * is refused as a whole (a profile, a lesson), where a false alarm costs more than in a log.
 */
export function holdsSecret(text: string): boolean {
  if (SHAPES.some((re) => text.search(re) >= 0) || redactValues(text, false, surelySecret) !== text) return true;
  // `postgres:postgres@localhost` is what every database starts with; `docker://alpine:3.18@sha256:…`, `localhost:3000?to=a@b.c`
  // and `me:GITHUB_TOKEN@host` hold none.
  const harmless = (pass: string, head: string) =>
    head.endsWith(`/${pass}:`) || /^(?:docker|oci):/i.test(head) || /^\d{1,5}[?#]|^[A-Z]+(?:_[A-Z]+)+$/.test(pass) || WORD_FOR_ONE.test(pass) || ELSEWHERE.test(pass);
  return redactLogins(text, (pass, head) => !harmless(pass, head)) !== text;
}

/** The value of a field, when the field's name says that it is a secret; `undefined`: it does not, or the value is none. */
export function redactField(name: string, value: string): string | undefined {
  const word = FIELD_NAME.exec(name)?.[0];
  return word && looksSecret({ name: word, alone: word === name, sign: ":", before: "quote", env: false }, value) ? MASK : undefined;
}

function redactValues(text: string, quotedOnly: boolean, isSecret = looksSecret): string {
  let out = "";
  let done = 0;
  HEAD.lastIndex = 0;
  for (let m = HEAD.exec(text); m; m = HEAD.exec(text)) {
    const { name, nameQuote, sign, gap, quote } = m.groups as { name: string; nameQuote?: string; sign: string; gap: string; quote?: string };
    const at = HEAD.lastIndex;
    const tight = sign === "=" && !/\s/.test(m[0]);
    const env = tight && !/[a-z]/.test(name);
    const head: Head = { name, alone: !/[\w-]/.test(text[m.index - 1] ?? ""), sign, before: quote ? "quote" : tight ? "tight" : "loose", env };
    // Without a quote, what stands on the next line is another line (`redact` still takes `password:` + line break).
    if (!quote && (quotedOnly || /[\r\n]/.test(gap))) continue;
    // `"token: ", x` and `"?token=" + x`: the quote ends a text that began before the name.
    if (quote && !nameQuote && /[\s,);]/.test(text[at] ?? "")) continue;
    let end = quote ? quotedEnd(text, at, quote, at + LOOK) : bareEnd(text, at, env ? BARE_ENV : BARE);
    if (!isSecret(head, text.slice(at, end))) continue; // goes on right here: the value may hold a name itself
    // The rest of a long value: each part of the text once, as the search goes on behind it.
    if (end === at + LOOK) end = quote ? quotedEnd(text, at, quote, text.length) : end + /^[^\s"'`]*/.exec(text.slice(end))![0].length;
    // `'ab'\''cd'` of a shell, `'ab''cd'` of SQL: the quote was one inside the password.
    if (quote && text.startsWith(quote, end) && (text.startsWith(quote, end + quote.length) || GLUED.test(text.slice(end + quote.length, end + quote.length + 9)))) end += /^\S*/.exec(text.slice(end))![0].length;
    out += `${text.slice(done, at)}[REDACTED]`;
    done = end;
    HEAD.lastIndex = end;
  }
  return out + text.slice(done);
}
