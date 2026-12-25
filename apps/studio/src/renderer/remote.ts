// What the "Remote control" panel shows (T-345): one state at a time, the first that holds. Without React; copy of
// `@silence/protocol` `RemoteStatusResult`.
import type { MsgKey, T } from "./i18n";

export type PhoneKind = "iphone" | "ipad" | "android" | "other";
export type RemoteNetState = "missing" | "signed_out" | "approval" | "off" | "starting" | "https" | "taken" | "public" | "not_served" | "error" | "ready";
export type RemoteStatus = {
  enabled: boolean;
  listening: boolean;
  port: number;
  error?: string;
  address?: string;
  connected: boolean;
  net?: { state: RemoteNetState; working: boolean; phone: boolean; url?: string; error?: string };
  net_pending?: true;
  paired_at?: number;
  device?: PhoneKind;
  pairing_until?: number;
  asking?: { id: string; number: number; device: PhoneKind; until: number };
  push?: { on: boolean; error?: string };
};
export type RemoteSet = { enabled?: boolean; pairing?: boolean; unpair?: true; connect?: true; open_tailscale?: true };

/** `port`: 5ilence itself cannot listen. The rest between `working` and `pairing` is Tailscale. */
export type RemotePanelState = "off" | "ask" | "port" | "working" | "missing" | "signed_out" | "approval" | "https" | "taken" | "public" | "net_off" | "not_served" | "net_error" | "pairing" | "none" | "paired";

export function panelState(s: RemoteStatus): RemotePanelState {
  if (!s.enabled) return "off";
  if (s.asking) return "ask";
  if (!s.listening) return "port";
  const net = s.net?.state;
  if (s.net_pending || s.net?.working || net === "starting") return "working";
  if (net === "off") return "net_off";
  if (net === "error") return "net_error";
  if (net && net !== "ready") return net;
  if (s.pairing_until) return "pairing";
  return s.paired_at === undefined ? "none" : "paired";
}

/** The user has something to do before the phone can come in. */
export const needsUser = (state: RemotePanelState): boolean => !["off", "ask", "working", "pairing", "none", "paired"].includes(state);

/** Tailscale is not where the user wants it: worth looking at again soon while the panel is open. */
export const isWaiting = (s: RemoteStatus): boolean => s.enabled && (s.net_pending === true || (s.net !== undefined && s.net.state !== "ready"));

/** "iPhone wants to connect". */
export const askText = (d: PhoneKind, t: T): string => (d === "other" ? t("remote.ask.other") : t("remote.ask", { device: t(deviceKey(d)) }));

export const deviceKey = (d: PhoneKind | undefined): MsgKey => `remote.device.${d ?? "other"}`;
