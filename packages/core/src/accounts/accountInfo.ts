// Every account of every AI, in words for an AI that asks (T-438): who, plan, limits. From what the core knows already: no Claude or Codex is
// started for it, as such a process could keep an account from being switched or removed, or write a login back. Emails are told to every AI
// (the user's choice, 2027-01-02); tokens and the ids of accounts and organizations to none, since a chat and its history can go to another AI.
import type { Backend } from "../backends/types.js";
import { stillHolds, USE_MS, type WindowSeen } from "../sessions/limitTable.js";
import type { LimitWaits } from "../sessions/limitWaits.js";
import { type Accounts, type CliAccounts, SHARED } from "./accounts.js";
import type { AccountProfile } from "./profile.js";

/** How long the answer waits for an AI that is asked how much it has left (agy). */
const LOOK_MS = 5_000;

export interface InfoSources {
  accounts: Pick<Accounts, "list" | "profiles" | "lookAtTerminal">;
  backends: Record<string, Backend | undefined>;
  limits: Pick<LimitWaits, "table" | "looked" | "now">;
  /** The CLIs may be asked who is signed in in the terminal. */
  ask: boolean;
  /** The provider wants the account in use verified first. */
  verify?: (cli: string) => boolean;
}

/** Text of somebody else (a label, an organization) in one line that cannot pass for more of the answer. */
const quoted = (s: string) => JSON.stringify(s.replace(/\p{C}+/gu, " ").slice(0, 100));
const email = (s: string) => s.replace(/[\p{C}\s]+/gu, "").slice(0, 200);
const two = (n: number) => String(n).padStart(2, "0");
const at = (ms: number) => {
  const d = new Date(ms);
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}`;
};
const percent = (used: number) => Math.round(used * 100);

const NAMES: Record<string, string> = { five_hour: "5-hour limit", seven_day: "weekly limit", "5h": "5-hour limit", "7d": "weekly limit", "30d": "30-day limit" };
const nameOf = (w: WindowSeen) => NAMES[w.name] ?? `limit ${quoted(w.name.replaceAll("_", " "))}`;
const holds = (w: WindowSeen, now: number) => now < (w.resets_at ?? w.at + USE_MS);

function limitText(w: WindowSeen, now: number): string {
  if (holds(w, now)) return `${nameOf(w)} ${percent(w.used)}% used${w.resets_at ? `, resets ${at(w.resets_at)}` : ""} (measured ${at(w.at)})`;
  return w.resets_at ? `${nameOf(w)} has reset since (${at(w.resets_at)}), not known how much is used now` : `${nameOf(w)} not known now (${percent(w.used)}% used at ${at(w.at)})`;
}

interface Row {
  id: string;
  who: string;
  tags: string[];
  /** Why it cannot be used now. */
  bad?: string;
}

function rowsOf(c: CliAccounts, here: string | undefined, verify: boolean): Row[] {
  const tags = (id: string, active: boolean) => [...(here === id || (here === undefined && active) ? ["this chat runs on it"] : []), ...(active ? ["in use for chats without an account of their own"] : [])];
  const wait = (active: boolean) => (active && verify ? { bad: "the provider wants it verified first (Settings → Accounts)" } : {});
  return [
    ...(c.shared ? [{ id: SHARED, who: c.shared.email ? email(c.shared.email) : "email not known", tags: ["the terminal's own login", ...(c.shared.same ? ["the same account as one saved in 5ilence, with one limit for both"] : []), ...tags(SHARED, c.shared.active)], ...(c.shared.signedOut ? { bad: "signed out" } : wait(c.shared.active)) }] : []),
    ...c.accounts.map((a) => ({
      id: a.id,
      who: [a.email && email(a.email), a.label !== a.email && `named ${quoted(a.label)}`].filter(Boolean).join(", "),
      tags: tags(a.id, a.active),
      ...(a.broken ? { bad: "has to be added again in Settings → Accounts" } : wait(a.active)),
    })),
    ...(c.unsaved ? [{ id: "", who: c.unsaved.email ? email(c.unsaved.email) : "email not known", tags: ["not saved in 5ilence yet", ...tags("", true)] }] : []),
  ];
}

function planText(p: AccountProfile, keepsPlan: boolean): string {
  const plan = p.plan ? `plan ${quoted(p.plan)}${p.planAt ? ` (seen ${at(p.planAt).slice(0, 10)})` : ""}` : keepsPlan ? "plan not known" : "plan not known: this AI does not tell it";
  return [plan, p.organization && `organization ${quoted(p.organization)}`, p.created && `account created ${p.created}`, p.subscribed && `subscribed since ${p.subscribed}`].filter(Boolean).join("; ");
}

/** For the AI of a chat of `chat.cli`, whose own choice of account is `chat.id`. */
export async function tellAccounts(o: InfoSources, chat: { cli: string; id?: string | undefined }): Promise<string> {
  const clis = Object.keys(o.backends).filter((cli) => o.backends[cli]);
  // The terminal's numbers may be of whoever was signed in there before.
  await Promise.all([o.limits.looked(clis, LOOK_MS), ...(o.ask ? clis.map((cli) => o.accounts.lookAtTerminal(cli, true).catch(() => undefined)) : [])]);
  const { available, clis: known } = await o.accounts.list(o.ask);
  const now = o.limits.now();
  const lines = [`All accounts in 5ilence. It is ${at(now)}, times are the user's local time. A percentage is of that account's own limit: plans differ in size.`];
  const left: Array<{ who: string; left: number }> = [];
  const unknown: string[] = [];
  for (const cli of clis) {
    const ai = o.backends[cli]!.info.name;
    const c = known.find((x) => x.cli === cli);
    lines.push("", `${ai}:`);
    if (!c) {
      lines.push("- uses its own sign-in, which 5ilence knows nothing of");
      continue;
    }
    if (!c.supported) {
      lines.push("- 5ilence cannot tell its accounts on this computer");
      continue;
    }
    if (!available) {
      lines.push("- the saved accounts cannot be read now");
      continue;
    }
    const rows = rowsOf(c, cli === chat.cli ? chat.id : "-", o.verify?.(cli) === true);
    if (!rows.length) lines.push("- no account");
    const profiles = await o.accounts.profiles(c).catch((): Record<string, AccountProfile> => ({}));
    const limits = o.limits.table.byAccount().accounts[cli] ?? {};
    const same = c.shared?.same;
    for (const r of rows) {
      // One account signed in to twice has one limit: of each number the newest, on either login. Nobody can say whether agy's terminal is
      // still the same person, so its numbers are told only while it is in use, and asked anew.
      const ids = same !== undefined && (r.id === SHARED || r.id === same) ? [SHARED, same] : [r.id];
      const from = ids.filter((id) => !(cli === "agy" && id === SHARED && !c.shared?.active));
      const raws = from.map((id) => limits[id] ?? {}).sort((a, b) => Math.max(a.use?.at ?? 0, a.out?.at ?? 0) - Math.max(b.use?.at ?? 0, b.out?.at ?? 0));
      const raw = raws.at(-1) ?? {};
      const seen = [...new Map(from.flatMap((id) => o.limits.table.windows({ cli, account: id })).sort((a, b) => a.at - b.at).map((w) => [w.name, w])).values()];
      // A later report that named no limit.
      const windows = raw.use && seen.every((w) => w.at < raw.use!.at) ? [...seen, { name: "nearest one", ...raw.use }] : seen;
      const { out } = stillHolds(raw, now);
      const good = windows.filter((w) => holds(w, now));
      const limit = [...(out ? [`OUT of its limit${out.resets_at ? ` until ${at(out.resets_at)}` : ", not known until when"} (said ${at(out.at)})`] : []), ...windows.map((w) => limitText(w, now))];
      lines.push(`- ${r.who}${r.tags.length ? ` (${r.tags.join("; ")})` : ""}${r.bad ? `: ${r.bad}` : ""}`, `  ${planText(profiles[r.id] ?? {}, cli !== "agy")}`, `  ${limit.length ? limit.join("; ") : "usage not known: it has not been used in 5ilence lately"}`);
      const who = `${ai} ${r.who}`;
      if (r.bad || out || (same !== undefined && r.id === SHARED)) continue;
      if (good.length) left.push({ who, left: 100 - percent(Math.max(...good.map((w) => w.used))) });
      else unknown.push(who);
    }
  }
  left.sort((a, b) => b.left - a.left);
  if (left.length) lines.push("", `Left of the limit each is nearest to, most first: ${left.map((x) => `${x.who} ${x.left}%`).join("; ")}.`);
  if (unknown.length) lines.push(`${left.length ? "" : "\n"}Not compared, no number that still holds: ${unknown.join("; ")}.`);
  return lines.join("\n");
}
