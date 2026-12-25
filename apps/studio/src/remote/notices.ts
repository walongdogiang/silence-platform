// Notices on this phone (T-280.10): what is in their way, and turning them on and off. The core keeps which phone gets
// them; the browser keeps the subscription, made for the core's key.
import { lang, t } from "./i18n";
import type { PushStatus } from "./jobTypes";

/** `insecure`…`denied`: something the user has to do first. `other`: another phone or browser gets them now. */
export type NoticeState = "insecure" | "home_screen" | "unsupported" | "denied" | "off" | "other" | "on";

export interface PhoneFacts {
  secure: boolean;
  ios: boolean;
  /** Opened from the home screen. */
  standalone: boolean;
  /** The browser has service workers, push and notifications. */
  able: boolean;
  permission: NotificationPermission;
}

export function phoneFacts(): PhoneFacts {
  const ua = navigator.userAgent;
  return {
    secure: window.isSecureContext,
    ios: /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1),
    standalone: (navigator as { standalone?: boolean }).standalone === true || window.matchMedia("(display-mode: standalone)").matches,
    able: "serviceWorker" in navigator && "PushManager" in window && "Notification" in window,
    permission: "Notification" in window ? Notification.permission : "default",
  };
}

/** In the order in which the user can solve them; `null`: nothing is in the way. */
export function inTheWay(f: PhoneFacts): NoticeState | null {
  if (!f.secure) return "insecure";
  if (f.ios && !f.standalone) return "home_screen";
  if (!f.able) return "unsupported";
  return f.permission === "denied" ? "denied" : null;
}

type Call = <T>(method: string, params?: unknown) => Promise<T>;

export function keyBytes(key: string): Uint8Array<ArrayBuffer> {
  const raw = atob(key.replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

function sameKey(sub: PushSubscription, key: string): boolean {
  const has = sub.options?.applicationServerKey;
  if (!has) return true; // the browser does not say
  const [a, b] = [new Uint8Array(has), keyBytes(key)];
  return a.length === b.length && a.every((x, i) => x === b[i]);
}

const subscription = async (): Promise<PushSubscription | null> => (await (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription()) ?? null;

/** The worker writes the notices and has no storage of its own: its address says in which language. The subscription stays. */
const register = () => navigator.serviceWorker.register(`sw.js?lang=${lang()}`);

/** The user picked another language. Without a worker, or while the computer cannot be reached, `syncNotices` does it later. */
export async function tellWorker(): Promise<void> {
  if (!("serviceWorker" in navigator)) return;
  if (await navigator.serviceWorker.getRegistration().catch(() => undefined)) await register().catch(() => undefined);
}

/**
 * How things stand, brought in line on the way: the core may have lost this phone (then it is told again), or this phone's
 * subscription may be worthless (another key, or ended by the push service: then it goes).
 */
export async function syncNotices(call: Call): Promise<{ state: "off" | "other" | "on"; key: string }> {
  // Ready before the user taps: iPhone wants the question for permission right in the tap.
  await register();
  let sub = await subscription();
  const s = await call<PushStatus>("push.status", sub ? { endpoint: sub.endpoint } : {});
  if (sub && (s.phone === "gone" || !sameKey(sub, s.key))) {
    await sub.unsubscribe();
    sub = null;
  }
  if (sub && s.phone === "none") {
    await call("push.subscribe", { subscription: sub.toJSON() });
    return { state: "on", key: s.key };
  }
  return { state: !sub ? "off" : s.phone === "this" ? "on" : "other", key: s.key };
}

/** From a tap. */
export async function turnOn(call: Call, key: string): Promise<"on" | "off" | "denied"> {
  const answer = await Notification.requestPermission(); // first, nothing before it
  if (answer !== "granted") return answer === "denied" ? "denied" : "off";
  const reg = await navigator.serviceWorker.ready;
  const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(key) });
  try {
    await call("push.subscribe", { subscription: sub.toJSON() });
  } catch (e) {
    await sub.unsubscribe().catch(() => false);
    throw e;
  }
  return "on";
}

/** Also for a phone that is unpaired: then `call` may fail, its own side ends all the same. */
export async function turnOff(call: Call): Promise<void> {
  if (!("serviceWorker" in navigator)) return;
  const sub = await subscription();
  if (!sub) return;
  try {
    await call("push.unsubscribe", { endpoint: sub.endpoint });
  } finally {
    await sub.unsubscribe();
  }
}

export async function testNotice(call: Call): Promise<string | null> {
  const sub = await subscription();
  if (!sub) return t("notices.notOn");
  const r = await call<{ ok: boolean; error?: string }>("push.test", { endpoint: sub.endpoint });
  return r.ok ? null : (r.error ?? t("notices.unknown"));
}
