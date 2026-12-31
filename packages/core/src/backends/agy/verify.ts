// Google wants the account verified before agy may answer (T-417). Words of agy 1.6.7 itself and of its log (2026-12-31); how it
// says so over ACP was not seen yet. agy adds a link that belongs to the account: it never goes into an event, an error or a log.
import { readFileSync } from "node:fs";
import path from "node:path";
import type { AiAccount } from "../types.js";
import { AGY_ACCOUNT_FILE } from "./account.js";
import { agyLog } from "./retryLog.js";

// Only sentences known word for word count (the user's choice, 2026-12-31): "verification is required" is said of much else, by APIs and in
// answers. Other words of agy are shown as they are. Not "Eligibility check failed" alone either: agy says that of a passing outage too.
const LEADS = ["error:", "eligibility check failed:", "account ineligible:"];
const LEAD = new RegExp(`^(?:⚠\\s*)?(?:(?:${LEADS.join("|")})\\s*)*`, "i");
/** All that a demand says, its link taken off: an answer with any other word in it is an answer. The first four begin one. */
const SENTENCES = [
  "verification required",
  "please verify your account in your browser to continue",
  "verify your account to continue",
  "account verification is required for your personal antigravity plan",
  "please complete verification in your browser to continue",
  "verify your account to continue using antigravity",
  "alternatively, select another available plan, or try signing in with a different personal google account",
];
const BEGIN = 4;
/** Longest first: one is the beginning of another. */
const BY_LENGTH = [...SENTENCES].sort((x, y) => y.length - x.length);
const MAX = 600;
const LINK = /\b(?:https?:\/\/|www\.)\S+|\b(?:[\w-]+\.)+google\.com\/\S*/gi;

export const noLinks = (words: string): string => words.replace(LINK, "").replace(/[ \t]+$/gm, "").trim();

/** `growing`: more may come, so its beginning is enough. */
function isDemand(words: string, growing: boolean): boolean {
  const body = words.trimStart().replace(LEAD, "").trimEnd();
  const plain = noLinks(body);
  let rest = plain.toLowerCase().replace(/\s+/g, " ");
  if (rest.length > MAX) return false;
  // The link comes after a whole sentence: an answer that is only a link is not one.
  if (growing && plain === body && [...SENTENCES.slice(0, BEGIN), ...LEADS].some((s) => s.startsWith(rest))) return true;
  if (!SENTENCES.slice(0, BEGIN).some((s) => rest.startsWith(s))) return false;
  for (let next: string | undefined; (next = BY_LENGTH.find((s) => rest.startsWith(s))); ) rest = rest.slice(next.length).replace(/^[.:!]? ?/, "");
  return !rest || (growing && [...SENTENCES, "https://"].some((s) => s.startsWith(rest)));
}

/** Inside the words of an error; "verification required" alone says too little there. */
const IN_ERROR = [...SENTENCES.slice(1, BEGIN), `${SENTENCES[0]}. ${SENTENCES[BEGIN]}`];

/** An error of agy, of a request or in its log is that demand: it has one of the sentences, or Google's own reason for it from the service agy talks to. */
export function demands(error: string): boolean {
  const words = error.toLowerCase().replace(/\s+/g, " ");
  return isDemand(error, false) || IN_ERROR.some((s) => words.includes(s)) || (/\bVALIDATION_REQUIRED\b/.test(error) && error.includes("cloudcode-pa.googleapis.com"));
}

/** Where Google lets an account be verified. A link anywhere else is not opened, whoever printed it. */
export function isVerifyPage(link: string): boolean {
  try {
    const u = new URL(link);
    return u.protocol === "https:" && u.host === "accounts.google.com" && !u.username && !u.password;
  } catch {
    return false;
  }
}

/** What `agy login` printed is that demand (T-421): `link` = the page to verify at, the first after it. The sign-in link comes before. */
export function loginDemand(said: string): { link?: string } | undefined {
  const lines = said.replace(/\u001b\[[0-9;]*[A-Za-z]/g, "").split(/\r?\n/);
  const at = lines.findIndex((l) => demands(l.trim()));
  if (at < 0) return undefined;
  const link = lines.slice(at).join("\n").match(/https:\/\/[^\s"'<>()]+/)?.[0];
  return link && isVerifyPage(link) ? { link } : {};
}

/** What an error may say of itself: without the link when it is the demand. */
export const safeError = (words: string): string => (demands(words) ? noLinks(words) : words);

/** An answer as it may be shown or kept. `growing`: it may have been stopped on its way in. */
export function safeAnswer(answer: string, growing = false): string {
  const at = demandAt(answer, growing);
  return at < 0 ? answer : answer.slice(0, at) + noLinks(answer.slice(at));
}

/** Where agy's demand begins in an answer: at its top, or at a last `⚠` line. -1: there is none. */
export function demandAt(answer: string, growing = false): number {
  if (!answer.trim()) return -1;
  if (isDemand(answer, growing)) return 0;
  const last = [...answer.matchAll(/\n[ \t]*⚠/g)].at(-1);
  return last && isDemand(answer.slice(last.index), growing) ? last.index : -1;
}

const log = (dir: string, pid: number | undefined): string => {
  const file = agyLog(dir, pid);
  try {
    return file ? readFileSync(file, "utf8") : "";
  } catch {
    return "";
  }
};

/** What Google said of the newest sign-in of agy process `pid`, if it wants the account verified. */
export function refusedAccount(dir: string, pid: number | undefined): string | undefined {
  const words = log(dir, pid);
  const at = words.lastIndexOf("Account ineligible: ");
  if (at < 0 || at < words.lastIndexOf("OAuth: authenticated successfully")) return undefined;
  const said = words.slice(at).split(/\r?\n/, 1)[0]!;
  return demands(said) ? noLinks(said) : undefined;
}

/** Whose login agy process `pid` runs on: the account chosen in Settings, else the terminal's, by the name agy logged for it. */
export function agyAccount(dir: string, pid: number | undefined): AiAccount {
  try {
    const { email } = JSON.parse(readFileSync(path.join(dir, AGY_ACCOUNT_FILE), "utf8")) as { email?: unknown };
    return { saved: true, ...(typeof email === "string" && email ? { email } : {}) };
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") return { saved: true };
  }
  const email = [...log(dir, pid).matchAll(/OAuth: authenticated successfully as (\S+@\S+)/g)].at(-1)?.[1];
  return email ? { email } : {};
}
