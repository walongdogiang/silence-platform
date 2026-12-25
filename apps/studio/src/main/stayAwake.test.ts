import { describe, expect, it } from "vitest";
import { StayAwake } from "./stayAwake";

describe("keeping the PC reachable for the phone (T-349)", () => {
  const make = (battery = false) => {
    const calls: boolean[] = [];
    return { calls, s: new StayAwake((on) => calls.push(on), battery) };
  };

  it("while Remote control is on, told once", () => {
    const { calls, s } = make();
    s.remote({ enabled: false });
    expect(calls).toEqual([]);
    s.remote({ enabled: true });
    s.remote({ enabled: true, listening: false });
    expect(calls).toEqual([true]);
    s.remote({ enabled: false });
    expect(calls).toEqual([true, false]);
  });

  it("not on battery, and again once it is plugged in", () => {
    const { calls, s } = make(true);
    s.remote({ enabled: true });
    expect(calls).toEqual([]);
    s.onBattery(false);
    s.onBattery(true);
    expect(calls).toEqual([true, false]);
  });

  it("a core that does not answer changes nothing", () => {
    const { calls, s } = make();
    s.remote({ enabled: true });
    s.remote(undefined);
    s.remote(null);
    s.remote({ error: "the core stopped" });
    expect(calls).toEqual([true]);
  });
});
