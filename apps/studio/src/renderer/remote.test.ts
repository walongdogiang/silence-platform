import { describe, expect, it } from "vitest";
import { isWaiting, needsUser, panelState, type RemoteStatus } from "./remote";

const on: RemoteStatus = { enabled: true, listening: true, port: 1, connected: false };
const net = (state: NonNullable<RemoteStatus["net"]>["state"], more: Partial<NonNullable<RemoteStatus["net"]>> = {}): RemoteStatus => ({ ...on, net: { state, working: false, phone: true, ...more } });
const asking = { id: "a", number: 47, device: "iphone" as const, until: 9 };

describe("the Remote control panel shows one state (T-345)", () => {
  it("in the order in which they matter", () => {
    expect(panelState({ ...on, enabled: false, asking })).toBe("off");
    expect(panelState({ ...net("off"), asking }), "a phone that asks comes before all else").toBe("ask");
    expect(panelState({ ...net("ready"), listening: false, error: "port 1 is in use" })).toBe("port");
    expect(panelState({ ...on, net_pending: true })).toBe("working");
    expect(panelState(net("off", { working: true }))).toBe("working");
    expect(panelState(net("starting"))).toBe("working");
    expect(panelState({ ...net("signed_out"), pairing_until: 9 }), "no QR code that leads nowhere").toBe("signed_out");
    expect(panelState({ ...net("ready"), pairing_until: 9, paired_at: 1 }), "also with a phone paired").toBe("pairing");
    expect(panelState(net("ready"))).toBe("none");
    expect(panelState({ ...net("ready"), paired_at: 1 })).toBe("paired");
  });

  it("does without Tailscale where the core does not look after it", () => {
    expect(panelState(on)).toBe("none");
    expect(isWaiting(on)).toBe(false);
  });

  it("knows when the user has something to do", () => {
    for (const s of ["missing", "signed_out", "approval", "https", "taken", "public", "off", "not_served", "error"] as const) {
      expect(needsUser(panelState(net(s))), s).toBe(true);
      expect(isWaiting(net(s))).toBe(true);
    }
    for (const s of ["off", "ask", "working", "pairing", "none", "paired"] as const) expect(needsUser(s)).toBe(false);
  });
});
