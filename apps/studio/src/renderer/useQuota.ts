// What Studio keeps about the usage limits of the AIs, for the whole app: which is out (T-103.7), how much each has used
// (T-372.15), the other accounts of the open chat's AI (T-227.2), and the chats that wait for a limit (T-415.1).
import { useEffect, useState } from "react";
import { otherAccounts } from "./components/QuotaBar";
import type { T } from "./i18n";
import { applyQuota, clearCli, clearOnTurn, loadQuota, nextReset, outNow, saveQuota, type QuotaMap } from "./quotaState";
import { applyUse, loadUse, nextExpiry, saveUse, usedOnTurn, type UseMap } from "./quotaUse";
import type { AccountsListResult, AccountView, CliId, LimitWait, SessionEvent } from "./types";

export function useQuota(o: {
  coreOn: boolean;
  activeCli: CliId;
  settingsOpen: boolean;
  /** Goes up when an account was added, which can be after Settings closed. */
  accountsAdded: number;
  /** Prefs: chats go on by themselves; `say`: with these words. */
  autoContinue: boolean;
  say: string;
  t: T;
  onSwitched: () => void;
}) {
  const { coreOn, activeCli, settingsOpen, accountsAdded, autoContinue, say, t } = o;
  /** Which AI is out; `now` moves on at each reset time. */
  const [quota, setQuota] = useState<QuotaMap>(() => loadQuota());
  /** How much each AI has used, for the ring under the chat list. */
  const [use, setUse] = useState<UseMap>(loadUse);
  const [now, setNow] = useState(() => Date.now());
  /** Bars the user closed: AI → `at` of the report it closed (a newer report shows the bar again). */
  const [hidden, setHidden] = useState<Record<string, number>>({});
  /** Chats that stopped at a limit, by session. */
  const [waits, setWaits] = useState<Record<string, LimitWait>>({});
  useEffect(() => {
    saveQuota(quota);
    saveUse(use);
    setNow(Date.now());
  }, [quota, use]);
  // One reset after the other: each time it fires, the next one is planned (`now`).
  useEffect(() => {
    const at = Date.now();
    const resets = Object.values(waits).flatMap((w) => (w.resets_at !== undefined && w.resets_at > at ? [w.resets_at] : []));
    const next = Math.min(nextReset(quota, at) ?? Infinity, nextExpiry(use, at) ?? Infinity, ...resets);
    if (next === Infinity) return;
    // setTimeout overflows past ~24.8 days; a later reset is checked again then.
    const id = window.setTimeout(() => setNow(Date.now()), Math.min(next - at + 500, 2 ** 31 - 1));
    return () => window.clearTimeout(id);
  }, [quota, use, now, waits]);
  useEffect(() => {
    if (coreOn) void window.silence?.rpc("core.set_auto_continue", { on: autoContinue, say }).catch(() => undefined); // an older core
  }, [coreOn, autoContinue, say]);

  /** The open chat's AI is out: its other saved accounts, offered in the bar. */
  const [accounts, setAccounts] = useState<{ cli: CliId; list: AccountView[] } | null>(null);
  const [switching, setSwitching] = useState<{ cli: CliId; busy: boolean; error: string } | null>(null);
  const outAt = coreOn ? outNow(quota, activeCli, now)?.at : undefined;
  useEffect(() => {
    setAccounts(null);
    setSwitching((s) => (s?.busy ? s : null));
    // Read again when Settings closes: an account may have been added there.
    if (outAt === undefined || settingsOpen) return;
    let live = true;
    window.silence
      ?.rpc("accounts.list")
      .then((r) => {
        const c = (r as AccountsListResult).clis.find((x) => x.cli === activeCli);
        if (live && c?.supported) setAccounts({ cli: activeCli, list: otherAccounts(c, t) });
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [activeCli, outAt, settingsOpen, accountsAdded]);
  const switched = (cli: CliId) => {
    setQuota((m) => clearCli(m, cli));
    setUse((m) => clearCli(m, cli));
    o.onSwitched();
  };
  async function useAccount(cli: CliId, id: string) {
    setSwitching({ cli, busy: true, error: "" });
    try {
      await window.silence.rpc("accounts.switch", { cli, id });
      switched(cli);
      setSwitching(null);
    } catch (e) {
      setSwitching({ cli, busy: false, error: e instanceof Error ? e.message : String(e) });
    }
  }
  const mine = switching?.cli === activeCli ? switching : null;

  return {
    quota,
    use,
    now,
    waits,
    setWaits,
    switched,
    /** A `quota` event, of any chat. */
    report(ev: Extract<SessionEvent, { type: "quota" }>) {
      setQuota((m) => applyQuota(m, ev, Date.now()));
      setUse((m) => applyUse(m, ev, Date.now()));
    },
    /** A turn that ended normally: that AI has quota again (agy sends no quota reports). */
    turnEnded(cli: CliId, stop: string, startedAt: number) {
      setQuota((m) => clearOnTurn(m, cli, stop, startedAt));
      setUse((m) => usedOnTurn(m, cli, stop, startedAt));
    },
    waitOf(sid: string, wait: LimitWait | null) {
      setWaits(({ [sid]: _old, ...rest }) => (wait ? { ...rest, [sid]: wait } : rest));
    },
    /** The part of `QuotaBar` that is about the AI of the open chat. */
    bar: {
      quota,
      now,
      hidden: hidden[activeCli] !== undefined && hidden[activeCli] === quota[activeCli]?.at,
      onDismiss: () => setHidden((h) => ({ ...h, [activeCli]: quota[activeCli]?.at ?? 0 })),
      accounts: accounts?.cli === activeCli ? accounts.list : [],
      onUseAccount: (id: string) => void useAccount(activeCli, id),
      switching: mine?.busy === true,
      error: mine?.error ?? "",
    },
  };
}
