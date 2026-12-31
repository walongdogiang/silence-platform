// Google wants the account verified before agy may answer (T-417). Words of agy 1.6.7 itself and of its log (2026-12-31); how it
// says so over ACP was not seen yet. agy adds a link that belongs to the account: it never goes into an event, an error or a log.
import { readFileSync } from "node:fs";
import path from "node:path";
import type { AiAccount } from "../types.js";
import { AGY_ACCOUNT_FILE } from "./account.js";
import { agyLog } from "./retryLog.js";

/** In an error of agy's API or of a request. Not "Eligibility check failed" alone: agy says that of a passing outage too. */
export const DEMAND = /VALIDATION_REQUIRED|verification (?:is )?required|verify your account/i;

const LEADS = ["error:", "eligibility check failed:", "account ineligible:"];
const LEAD = new RegExp(`^(?:⚠\\s*)?(?:(?:${LEADS.join("|")})\\s*)*`, "i");
const STARTS = ["verification required", "please verify your account in your browser to continue", "verify your account to continue", "account verification is required"];
/** The whole first line of a demand, its link taken off. */
const FIRST = /^(?:verification required[.!]?(?: please complete verification in your browser to continue\.?)?|please verify your account in your browser to continue[:.]?|verify your account to continue(?: using antigravity)?\.?|account verification is required for [^\n]*)$/i;
const MAX = 600;
const LINK = /\b(?:https?:\/\/|www\.)\S+|\b(?:[\w-]+\.)+google\.com\/\S*/gi;

export const noLinks = (words: string): string => words.replace(LINK, "").replace(/[ \t]+$/gm, "").trim();

/** `growing`: more may come, so its beginning is enough. */
function isDemand(words: string, growing: boolean): boolean {
  const body = words.trimStart().replace(LEAD, "");
  if (noLinks(body).length > MAX) return false;
  const end = body.indexOf("\n");
  const line = noLinks(end < 0 ? body : body.slice(0, end)).toLowerCase();
  if (FIRST.test(line)) return true;
  return growing && end < 0 && [...STARTS, ...LEADS].some((s) => s.startsWith(line) || line.startsWith(s));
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
  return DEMAND.test(said) ? noLinks(said) : undefined;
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
