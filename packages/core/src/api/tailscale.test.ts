// Tailscale turned on and pointed at the core (T-345), against a scripted `tailscale`: the real one is never run here.
import { afterEach, describe, expect, it, vi } from "vitest";
import { NetKeeper, type NetView, type Run, runner, servedAt, type Tailscale, TailscaleCli, tailscaleExe } from "./tailscale.js";

const PORT = 47615;
const HOST = "my-pc.tail1234.ts.net";
const web = (to: string, at = `${HOST}:443`) => ({ TCP: { "443": { HTTPS: true } }, Web: { [at]: { Handlers: { "/": { Proxy: to } } } } });
const OURS = web(`http://127.0.0.1:${PORT}`);

/** A computer with Tailscale: what it says, and what each command does to it. */
function computer(o: { state?: string; certs?: boolean; serve?: object; peers?: object; up?: string; after?: () => void; consent?: boolean; refuse?: string } = {}) {
  const w = { state: o.state ?? "Running", certs: o.certs !== false, serve: o.serve ?? {}, done: [] as string[] };
  const run: Run = async (args) => {
    const cmd = args.join(" ");
    if (cmd === "status --json")
      return { code: 0, out: JSON.stringify({ BackendState: w.state, CertDomains: w.certs ? [HOST] : null, Self: { DNSName: `${HOST}.`, UserID: 1 }, Peer: o.peers ?? null }) };
    if (cmd === "serve status --json") return { code: 0, out: JSON.stringify(w.serve) };
    w.done.push(cmd);
    if (cmd === "up") {
      if (o.up) return { code: 1, out: `warning\n${o.up}\n` };
      w.state = "Running";
    } else if (cmd === `serve --bg ${PORT}`) {
      if (o.consent) return { code: null, out: "Serve is not enabled on your tailnet.\nTo enable, visit:\n\n         https://login.tailscale.com/f/serve?node=abc\n" };
      if (o.refuse) return { code: 1, out: o.refuse };
      w.serve = OURS;
    } else if (cmd === "serve --https=443 --set-path=/ off") w.serve = {};
    o.after?.();
    return { code: 0, out: "" };
  };
  return Object.assign(w, { cli: new TailscaleCli({ find: () => "tailscale", run, platform: "win32", startMs: 0 }) });
}

const writes = ["set --unattended=true", `serve --bg ${PORT}`];

describe("Tailscale: reading", () => {
  it("knows each state the user may be in", async () => {
    const read = async (o: Parameters<typeof computer>[0]) => {
      const c = computer(o);
      const v = await c.cli.read(PORT);
      expect(c.done, "reading changes nothing").toEqual([]);
      return v;
    };
    expect(await read({ serve: OURS })).toEqual({ state: "ready", address: `https://${HOST}`, phone: false });
    expect(await read({})).toMatchObject({ state: "not_served", address: `https://${HOST}` });
    expect(await read({ state: "Stopped", serve: OURS })).toMatchObject({ state: "off", address: `https://${HOST}` });
    expect(await read({ state: "Starting" })).toMatchObject({ state: "starting" });
    expect(await read({ state: "NeedsLogin" })).toEqual({ state: "signed_out" });
    expect(await read({ state: "NeedsMachineAuth" })).toEqual({ state: "approval" });
    expect(await read({ certs: false })).toMatchObject({ state: "https" });
    expect(await read({ state: "Odd" })).toMatchObject({ state: "error", error: "Tailscale says Odd" });
    expect(await new TailscaleCli({ find: () => null }).read(PORT)).toEqual({ state: "missing" });
  });

  it("says why it cannot read: a refusal, no JSON, no program", async () => {
    const said = async (run: Run) => (await new TailscaleCli({ find: () => "x", run }).read(PORT)).error;
    expect(await said(async () => ({ code: 1, out: "a\nfailed to connect to local Tailscale service\n" }))).toBe("failed to connect to local Tailscale service");
    expect(await said(async () => ({ code: 0, out: "<html>" }))).toContain("cannot read");
    expect(await said(async () => ({ code: null, out: "" }))).toContain("in time");
    expect(await said(async () => Promise.reject(new Error("ENOENT")))).toBe("ENOENT");
  });

  it("sees a phone only when it is the same user's", async () => {
    const phone = async (peers: object) => (await computer({ peers }).cli.read(PORT)).phone;
    expect(await phone({ a: { OS: "iOS", UserID: 1 } })).toBe(true);
    expect(await phone({ a: { OS: "android", UserID: 1 } })).toBe(true);
    expect(await phone({ a: { OS: "iOS", UserID: 2 }, b: { OS: "windows", UserID: 1 } })).toBe(false);
  });

  it("knows what port 443 serves", () => {
    const at = (c: object) => servedAt(c, HOST, PORT);
    expect(at(OURS)).toBe("ready");
    expect(at(web(`http://localhost:${PORT}`))).toBe("ready");
    expect(at({ TCP: null, Web: null })).toBe("not_served");
    expect(at({ TCP: { "443": { HTTPS: true } }, Web: { [`${HOST}:443`]: { Handlers: { "/other": { Proxy: "http://127.0.0.1:1" } } } } }), "another path is no trouble").toBe("not_served");
    expect(at(web("http://127.0.0.1:3000"))).toBe("taken");
    expect(at({ TCP: { "443": { TCPForward: "127.0.0.1:22" } } })).toBe("taken");
    expect(at({ ...OURS, Foreground: { s1: web("http://127.0.0.1:3000") } })).toBe("taken");
    expect(at({ ...OURS, AllowFunnel: { [`${HOST}:443`]: true } })).toBe("public");
    expect(at({ ...OURS, AllowFunnel: { [`${HOST}:8443`]: true } })).toBe("ready");
  });

  it("looks for the program only where the installer puts it", () => {
    const seen: string[] = [];
    expect(tailscaleExe("win32", (p) => (seen.push(p), false))).toBeNull();
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatch(/Tailscale\\tailscale\.exe$/);
  });
});

describe("Tailscale: the switch", () => {
  it("off → on: turns it on without flags, keeps it on, points it here", async () => {
    const c = computer({ state: "Stopped" });
    expect(await c.cli.connect(PORT)).toMatchObject({ state: "ready" });
    expect(c.done).toEqual(["up", ...writes]);
  });

  it("already in order: nothing about serve is written", async () => {
    const c = computer({ state: "Stopped", serve: OURS });
    expect(await c.cli.connect(PORT)).toMatchObject({ state: "ready" });
    expect(c.done).toEqual(["up", "set --unattended=true"]);
  });

  it("never over something else, never onto the internet, never signs in", async () => {
    for (const [o, state] of [
      [{ serve: web("http://127.0.0.1:3000") }, "taken"],
      [{ serve: { TCP: { "443": { TCPForward: "x:1" } } } }, "taken"],
      [{ serve: { ...OURS, AllowFunnel: { [`${HOST}:443`]: true } } }, "public"],
      [{ state: "NeedsLogin" }, "signed_out"],
      [{ state: "NeedsMachineAuth" }, "approval"],
    ] as const) {
      const c = computer(o);
      expect(await c.cli.connect(PORT)).toMatchObject({ state });
      expect(c.done, state).toEqual([]);
    }
  });

  it("certificates not allowed: gives the link of Tailscale's own site", async () => {
    const c = computer({ certs: false, consent: true });
    expect(await c.cli.connect(PORT)).toMatchObject({ state: "https", url: "https://login.tailscale.com/f/serve?node=abc" });
  });

  it("refused: says why, and in which state it is left", async () => {
    expect(await computer({ state: "Stopped", up: "not today" }).cli.connect(PORT)).toMatchObject({ state: "off", error: "not today" });
    expect(await computer({ refuse: "access denied" }).cli.connect(PORT)).toMatchObject({ state: "not_served", error: "access denied" });
  });

  it("stops writing once the user has changed their mind", async () => {
    let on = true;
    const c = computer({ state: "Stopped", after: () => (on = false) });
    await c.cli.connect(PORT, () => on);
    expect(c.done).toEqual(["up"]);
  });

  it("on → off: takes away only what leads here; Tailscale stays on", async () => {
    const c = computer({ serve: OURS });
    expect(await c.cli.disconnect(PORT)).toBe(true);
    expect(c.done).toEqual(["serve --https=443 --set-path=/ off"]);
    for (const serve of [{}, web("http://127.0.0.1:3000")]) {
      const other = computer({ serve });
      expect(await other.cli.disconnect(PORT)).toBe(true);
      expect(other.done).toEqual([]);
    }
    const stopped = computer({ serve: OURS, state: "Stopped" });
    expect(await stopped.cli.disconnect(PORT), "left for the next start").toBe(false);
    expect(stopped.done).toEqual([]);
  });
});

describe("running a program", () => {
  const node = (js: string, o: Parameters<Run>[1]) => runner(process.execPath, ["-e"])([js], o);
  it("keeps an answer apart from a warning next to it", async () => {
    expect(await node("console.error('Warning: x'); console.log('{}')", { timeoutMs: 20_000 })).toMatchObject({ code: 0, stdout: "{}\n" });
  });

  it("ends one that waits, once it has said what is needed, and one that is too slow", async () => {
    expect(await node("console.error('see https://x/ '); setInterval(()=>{},1000)", { timeoutMs: 20_000, until: /https:\S+(?=\s)/ })).toMatchObject({ code: null, out: expect.stringContaining("https://x/") as string });
    expect(await node("setInterval(()=>{},1000)", { timeoutMs: 300 })).toMatchObject({ code: null });
    expect(await node("process.exit(3)", { timeoutMs: 20_000 })).toMatchObject({ code: 3 });
    await expect(runner("no-such-program-5ilence")([], { timeoutMs: 1000 })).rejects.toThrow();
  });
});

describe("NetKeeper", () => {
  const keepers: NetKeeper[] = [];
  afterEach(() => keepers.splice(0).forEach((k) => k.stop()));

  /** `says`: what Tailscale answers, by hand; `held`: `connect` waits. */
  function keep(first: NetView, o: { listening?: () => boolean } = {}) {
    const w = { says: first, did: [] as string[], ready: 0, shown: [] as string[], hold: null as Promise<void> | null };
    const ts: Tailscale = {
      read: async () => (w.did.push("read"), w.says),
      connect: async (_p, still) => {
        w.did.push("connect");
        await w.hold;
        return still?.() === false ? { state: "error" } : w.says;
      },
      disconnect: async () => (w.did.push("disconnect"), true),
      open: () => void w.did.push("open"),
    };
    const k: NetKeeper = new NetKeeper(ts, {
      port: () => PORT,
      listening: o.listening ?? (() => true),
      changed: () => void w.shown.push(`${k.now()?.state ?? "-"}${k.now()?.working ? "+" : ""}`),
      ready: () => void w.ready++,
      soonMs: 5,
      laterMs: 60_000,
    });
    keepers.push(k);
    return Object.assign(w, { k });
  }
  const state = (w: { k: NetKeeper }, s: string) => vi.waitFor(() => expect(w.k.now()?.state).toBe(s));

  it("opening Studio only looks: what the user turned off stays off", async () => {
    const w = keep({ state: "off" });
    w.k.set(true, false);
    await state(w, "off");
    expect(w.did).toEqual(["read"]);
    expect(w.ready).toBe(0);
  });

  it("goes on by itself once the user has installed it and signed in, without flicker", async () => {
    const w = keep({ state: "missing" });
    w.k.set(true, true);
    await state(w, "missing");
    w.says = { state: "signed_out" };
    await state(w, "signed_out");
    w.says = { state: "ready" };
    await state(w, "ready");
    await vi.waitFor(() => expect(w.ready).toBe(1));
    expect(w.shown.filter((x) => x.endsWith("+")).length, "working is shown for the click alone").toBeLessThanOrEqual(1);
    w.k.look();
    expect(w.did.at(-1)).toBe("connect");
  });

  it("what the user turns off in Tailscale after the click stays off", async () => {
    const w = keep({ state: "taken" });
    w.k.set(true, true);
    await state(w, "taken");
    w.says = { state: "off" };
    await state(w, "off");
    const before = w.did.length;
    expect(w.did.slice(w.did.lastIndexOf("connect") + 1), "seen by looking").toContain("read");
    await new Promise((r) => setTimeout(r, 40));
    expect(w.did.slice(before)).not.toContain("connect");
    w.says = { state: "ready" };
    w.k.set(true, true);
    await vi.waitFor(() => expect(w.ready).toBe(1));
  });

  it("a look that fails does not lose the address, and is soon repeated without a click", async () => {
    const w = keep({ state: "ready", address: "https://x", phone: true });
    w.k.set(true, false);
    await state(w, "ready");
    w.says = { state: "error", error: "slow" };
    await new Promise((r) => setTimeout(r, 1100));
    w.k.look();
    await vi.waitFor(() => expect(w.k.now()).toMatchObject({ state: "error", error: "slow", address: "https://x", phone: true }));
    w.says = { state: "ready", address: "https://x" };
    await state(w, "ready");
    expect(w.did).not.toContain("connect");
  });

  it("after a refusal it does not ask again by itself, and the reason stays until the user tries again", async () => {
    const w = keep({ state: "off", error: "not today" });
    w.k.set(true, true);
    await state(w, "off");
    w.says = { state: "off" };
    await new Promise((r) => setTimeout(r, 1100)); // `look` leaves a second between two looks
    w.k.look();
    await vi.waitFor(() => expect(w.did).toEqual(["connect", "read"]));
    await vi.waitFor(() => expect(w.k.now()).toMatchObject({ error: "not today" }));
    w.k.set(true, true);
    await vi.waitFor(() => expect(w.k.now()).toEqual({ state: "off", working: false }));
  });

  it("asks for the link to allow certificates once, and goes on when they are allowed", async () => {
    const w = keep({ state: "https", url: "https://login.tailscale.com/f/x" });
    w.k.set(true, true);
    await state(w, "https");
    w.says = { state: "https" };
    await vi.waitFor(() => expect(w.did.length).toBeGreaterThan(3));
    expect(w.did.filter((d) => d === "connect")).toHaveLength(1);
    expect(w.k.now()?.url).toBe("https://login.tailscale.com/f/x");
    w.says = { state: "ready" };
    await vi.waitFor(() => expect(w.ready).toBe(1));
  });

  it("flipped quickly: only the last way it stands counts", async () => {
    const w = keep({ state: "ready" });
    let go = () => {};
    w.hold = new Promise((r) => (go = r));
    w.k.set(true, true);
    w.k.set(false, true);
    w.k.set(true, true);
    w.k.set(false, true);
    go();
    await vi.waitFor(() => expect(w.did).toEqual(["connect", "disconnect"]));
    await new Promise((r) => setTimeout(r, 20));
    expect(w.k.now()).toBeNull();
    expect(w.ready).toBe(0);
  });

  it("leads nothing to a port that is not 5ilence's", async () => {
    const w = keep({ state: "not_served" }, { listening: () => false });
    w.k.set(true, true);
    await state(w, "not_served");
    expect(w.did).not.toContain("connect");
  });
});
