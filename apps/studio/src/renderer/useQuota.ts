// What Studio keeps about the usage limits of the AIs, for the whole app: which is out (T-103.7), how much each has used
// (T-372.15), the other accounts of the open chat's AI (T-227.2), and the chats that wait for a limit (T-415.1).
import { useEffect, useMemo, useState } from "react";
import { isSignedOut, setAis, useAis } from "./ais";
import { otherAccounts } from "./components/QuotaBar";
import type { T } from "./i18n";
import { nextReset, outNow } from "./quotaState";
import { nextExpiry } from "./quotaUse";
import { readLimits } from "./switchOrder";
import type { AccountsListResult, AccountView, AiLimits, CliId, LimitWait } from "./types";

/** The AIs again: the core looks beside it who is signed in. */
export const askAis = () => void window.silence?.rpc("ai.list").then(setAis, () => undefined);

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
  const [limits, setLimits] = useState<AiLimits>({});
  const { quota, use } = useMemo(() => readLimits(limits), [limits]);
  const [now, setNow] = useState(() => Date.now());
  /** Bars the user closed: AI → `at` of the report it closed (a newer report shows the bar again). */
  const [hidden, setHidden] = useState<Record<string, number>>({});
  /** Chats that stopped at a limit, by session. */
  const [waits, setWaits] = useState<Record<string, LimitWait>>({});
  useEffect(
    () =>
      window.silence?.onEvent((payload) => {
        const next = (payload as { ai_limits?: { limits?: AiLimits } }).ai_limits?.limits;
        if (next) setLimits(next);
      }),
    [],
  );
  useEffect(() => setNow(Date.now()), [limits]);
  // One reset after the other: each time it fires, the next one is planned (`now`).
  useEffect(() => {
    const at = Date.now();
    const resets = Object.values(waits).flatMap((w) => (w.resets_at !== undefined && w.resets_at > at ? [w.resets_at] : []));
    const back = Object.values(limits).flatMap((l) => (l.not_ready_until !== undefined && l.not_ready_until > at ? [l.not_ready_until] : []));
    const next = Math.min(nextReset(quota, at) ?? Infinity, nextExpiry(use, at) ?? Infinity, ...resets, ...back);
    if (next === Infinity) return;
    // setTimeout overflows past ~24.8 days; a later reset is checked again then.
    const id = window.setTimeout(() => setNow(Date.now()), Math.min(next - at + 500, 2 ** 31 - 1));
    return () => window.clearTimeout(id);
  }, [limits, now, waits]);
  useEffect(() => {
    if (coreOn) void window.silence?.rpc("core.set_auto_continue", { on: autoContinue, say }).catch(() => undefined); // an older core
  }, [coreOn, autoContinue, say]);

  /** The open chat's AI is out: its other saved accounts, offered in the bar. */
  const [accounts, setAccounts] = useState<{ cli: CliId; list: AccountView[] } | null>(null);
  const [switching, setSwitching] = useState<{ cli: CliId; busy: boolean; error: string } | null>(null);
  const outAt = coreOn ? outNow(quota, activeCli, now)?.at : undefined;
  useEffect(() => {
    if (!coreOn) return;
    window.silence
      ?.rpc("ai.limits", { fresh: true })
      .then((r) => setLimits((r as { limits?: AiLimits } | null)?.limits ?? {}))
      .catch(() => undefined); // an older core
  }, [coreOn]);
  // The bar comes up: the numbers on its buttons should be new. What changes comes as an event.
  const barUp = outAt !== undefined;
  /** `SignInBar` is up, or some AI has the mark in the picker (T-437.2). */
  const { ais } = useAis();
  const signedOut = coreOn && isSignedOut(activeCli);
  const anyOut = coreOn && ais.some((a) => a.signedOut);
  useEffect(() => {
    if (!anyOut) return;
    // The user may come back from signing in elsewhere.
    window.addEventListener("focus", askAis);
    return () => window.removeEventListener("focus", askAis);
  }, [anyOut]);
  useEffect(() => {
    if (barUp) void window.silence?.rpc("ai.limits", { fresh: true }).catch(() => undefined);
  }, [barUp]);
  useEffect(() => {
    setAccounts(null);
    setSwitching((s) => (s?.busy ? s : null));
    // Read again when Settings closes: an account may have been added there.
    if ((outAt === undefined && !signedOut) || settingsOpen) return;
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
  }, [activeCli, outAt, signedOut, settingsOpen, accountsAdded]);
  // The numbers of the new account came with `ai.limits_changed` (T-418.3).
  const switched = () => o.onSwitched();
  async function useAccount(cli: CliId, id: string) {
    setSwitching({ cli, busy: true, error: "" });
    try {
      await window.silence.rpc("accounts.switch", { cli, id });
      switched();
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
    waitOf(sid: string, wait: LimitWait | null) {
      setWaits(({ [sid]: _old, ...rest }) => (wait ? { ...rest, [sid]: wait } : rest));
    },
    /** No login the AI of the open chat could run on. */
    signedOut,
    /** The part of `QuotaBar` that is about the AI of the open chat. */
    bar: {
      limits,
      now,
      // Without a login the limit does not matter.
      hidden: signedOut || (hidden[activeCli] !== undefined && hidden[activeCli] === quota[activeCli]?.at),
      onDismiss: () => setHidden((h) => ({ ...h, [activeCli]: quota[activeCli]?.at ?? 0 })),
      accounts: accounts?.cli === activeCli ? accounts.list : [],
      onUseAccount: (id: string) => void useAccount(activeCli, id),
      switching: mine?.busy === true,
      error: mine?.error ?? "",
    },
  };
}
