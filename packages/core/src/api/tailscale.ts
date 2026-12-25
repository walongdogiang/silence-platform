// Tailscale for the phone (T-345): 5ilence turns it on, points `tailscale serve` at the remote port and reads this computer's
// address, so that the user only has a switch. It writes only after a click of the user (and, with the switch off, takes away
// what still leads to the closed port), never over what serves something else,
// never opens anything to the internet (Funnel), and never signs in: that happens in Tailscale's own app.
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";

/**
 * `starting`: on its way by itself. `off`: the user turned Tailscale off. `approval`: the network's admin has to let this computer in.
 * `https`: certificates are not allowed yet (`url`: where the user allows them). `taken`: port 443 serves something else.
 * `public`: 443 is open to the internet. `not_served`: all is well, but nothing leads to 5ilence yet.
 */
export type NetState = "missing" | "signed_out" | "approval" | "off" | "starting" | "https" | "taken" | "public" | "not_served" | "error" | "ready";

export interface NetView {
  state: NetState;
  /** `https://<this computer>.<network>.ts.net`; known as soon as the computer is signed in. */
  address?: string;
  /** A phone of the same user is in the network: it needs no word about installing Tailscale. */
  phone?: boolean;
  url?: string;
  /** Why the state is what it is: Tailscale could not be read (`error`), or refused what was asked of it (any other state). */
  error?: string;
}

export interface Tailscale {
  /** Changes nothing. */
  read(port: number): Promise<NetView>;
  /** All that can be done without the user. `still`: asked before each write; no = stop. */
  connect(port: number, still?: () => boolean): Promise<NetView>;
  /** Takes away what leads to `port`; Tailscale itself stays as it is. False: it is off, so that cannot be done now. */
  disconnect(port: number, still?: () => boolean): Promise<boolean>;
  /** Tailscale's own window, to sign in. */
  open(): void;
}

export interface RunResult {
  /** null: it was stopped (too slow, or `until` was seen). */
  code: number | null;
  /** All it said. */
  out: string;
  /** Without what went to stderr, where it may warn about something next to a good answer. */
  stdout?: string;
}
/** `until`: the program waits after it has said this; it is stopped then. */
export type Run = (args: string[], o: { timeoutMs: number; until?: RegExp }) => Promise<RunResult>;

const READ_MS = 10_000;
const WRITE_MS = 30_000;
/** How long `up` may take to be of use, after it has returned. */
const START_MS = 15_000;
const MAX_OUT = 4 * 1024 * 1024;
/** What `serve` prints while certificates are not allowed; only Tailscale's own site is ever opened. */
const CONSENT = /https:\/\/login\.tailscale\.com\/[A-Za-z0-9/_\-.?=&%]+(?=\s)/;

/** Where the installer puts it. Not looked up in PATH: a program of that name in a project's folder must never run. */
export function tailscaleExe(platform: NodeJS.Platform = process.platform, exists: (p: string) => boolean = existsSync): string | null {
  const places =
    platform === "win32"
      ? [path.win32.join(process.env.ProgramFiles || "C:\\Program Files", "Tailscale", "tailscale.exe")]
      : platform === "darwin"
        ? ["/Applications/Tailscale.app/Contents/MacOS/Tailscale", "/usr/local/bin/tailscale", "/opt/homebrew/bin/tailscale"]
        : ["/usr/bin/tailscale", "/usr/local/bin/tailscale"];
  return places.find(exists) ?? null;
}

/** Runs one program without a shell, for a limited time. */
export const runner =
  (exe: string, before: string[] = []): Run =>
  (args, o) =>
    new Promise((resolve, reject) => {
      const child = spawn(exe, [...before, ...args], { stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
      let out = "";
      let stdout = "";
      let stopped = false;
      const stop = () => {
        stopped = true;
        child.kill();
      };
      const timer = setTimeout(stop, o.timeoutMs);
      const hear = (d: string) => {
        if (stopped) return;
        out += d;
        if (out.length > MAX_OUT || o.until?.test(out)) stop();
      };
      child.stdout.setEncoding("utf8").on("data", (d: string) => {
        if (!stopped) stdout += d;
        hear(d);
      });
      // What went wrong is said there, and so may be the link of `CONSENT`.
      child.stderr.setEncoding("utf8").on("data", hear);
      child.once("error", (e) => {
        clearTimeout(timer);
        reject(e);
      });
      child.once("close", (code) => {
        clearTimeout(timer);
        resolve({ code: stopped ? null : code, out, stdout });
      });
    });

interface Status {
  BackendState?: string;
  CertDomains?: string[] | null;
  Self?: { DNSName?: string; UserID?: number };
  Peer?: Record<string, { OS?: string; UserID?: number }> | null;
}
interface ServeConfig {
  TCP?: Record<string, { HTTPS?: boolean; HTTP?: boolean; TCPForward?: string }> | null;
  Web?: Record<string, { Handlers?: Record<string, { Proxy?: string }> | null }> | null;
  AllowFunnel?: Record<string, boolean> | null;
  /** What a `tailscale serve` that is still running in some terminal serves. */
  Foreground?: Record<string, ServeConfig> | null;
}

const leadsTo = (proxy: string | undefined, port: number): boolean => proxy === `http://127.0.0.1:${port}` || proxy === `http://localhost:${port}`;

/** What `https://<host>/` does now. */
export function servedAt(c: ServeConfig, host: string, port: number): "ready" | "not_served" | "taken" | "public" {
  const all = [c, ...Object.values(c.Foreground ?? {})];
  if (all.some((x) => Object.entries(x.AllowFunnel ?? {}).some(([at, on]) => on && at.endsWith(":443")))) return "public";
  if (all.slice(1).some((x) => x.TCP?.["443"])) return "taken";
  const tcp = c.TCP?.["443"];
  if (tcp && (tcp.TCPForward || !tcp.HTTPS)) return "taken";
  const root = c.Web?.[`${host}:443`]?.Handlers?.["/"];
  if (!root) return "not_served";
  return leadsTo(root.Proxy, port) ? "ready" : "taken";
}

/** Its last line that says something, for the user; never the whole output. */
function reason(r: RunResult): string {
  if (r.code === null) return "Tailscale did not answer in time";
  const line = r.out.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).at(-1) ?? "";
  return (line || `Tailscale ended with ${r.code}`).slice(0, 200);
}

export class TailscaleCli implements Tailscale {
  private readonly find: () => string | null;
  private readonly run: (exe: string) => Run;
  private readonly startMs: number;

  constructor(private readonly o: { find?: () => string | null; run?: Run; platform?: NodeJS.Platform; startMs?: number; openApp?: (exe: string) => void } = {}) {
    this.find = o.find ?? (() => tailscaleExe());
    this.run = (exe) => o.run ?? runner(exe);
    this.startMs = o.startMs ?? START_MS;
  }

  async read(port: number): Promise<NetView> {
    const exe = this.find(); // looked for each time: the user may be installing it
    if (!exe) return { state: "missing" };
    try {
      return await this.look(this.run(exe), port);
    } catch (e) {
      return { state: "error", error: e instanceof Error ? e.message : String(e) };
    }
  }

  private async json<T>(run: Run, args: string[]): Promise<T> {
    const r = await run([...args, "--json"], { timeoutMs: READ_MS });
    if (r.code !== 0) throw new Error(reason(r));
    try {
      return (JSON.parse(r.stdout ?? r.out) ?? {}) as T;
    } catch {
      throw new Error("Tailscale answered something 5ilence cannot read");
    }
  }

  private async look(run: Run, port: number): Promise<NetView> {
    const s = await this.json<Status>(run, ["status"]);
    const host = (s.CertDomains?.[0] ?? s.Self?.DNSName ?? "").replace(/\.$/, "").toLowerCase();
    const mine = Object.values(s.Peer ?? {}).some((p) => /^(ios|android)$/i.test(p.OS ?? "") && p.UserID === s.Self?.UserID);
    const known = { ...(/^[a-z0-9.-]+$/.test(host) ? { address: `https://${host}` } : {}), phone: mine };
    switch (s.BackendState) {
      case "Running":
        break;
      case "Stopped":
        return { state: "off", ...known };
      case "Starting":
        return { state: "starting", ...known };
      case "NeedsMachineAuth":
        return { state: "approval" };
      case "NeedsLogin":
      case "NoState":
        return { state: "signed_out" };
      default:
        return { state: "error", error: `Tailscale says ${String(s.BackendState).slice(0, 40)}` };
    }
    if (!s.CertDomains?.length || !known.address) return { state: "https", ...known };
    return { state: servedAt(await this.json<ServeConfig>(run, ["serve", "status"]), host, port), ...known };
  }

  async connect(port: number, still: () => boolean = () => true): Promise<NetView> {
    let v = await this.read(port);
    const exe = this.find();
    if (!exe) return v;
    const run = this.run(exe);
    const failed = (r: RunResult): NetView => ({ ...v, error: reason(r) });
    try {
      if (v.state === "off") {
        if (!still()) return v;
        // Without any flag: with one, it refuses when the user has settings of their own.
        const up = await run(["up"], { timeoutMs: WRITE_MS });
        v = await this.read(port);
        if (v.state === "off") return failed(up);
      }
      for (const end = Date.now() + this.startMs; v.state === "starting" && still() && Date.now() < end; v = await this.read(port)) await new Promise((r) => setTimeout(r, 500));
      if (v.state !== "ready" && v.state !== "not_served" && v.state !== "https") return v;
      if (!still()) return v;
      // Windows stops Tailscale when the user signs out of Windows, unless told otherwise. Nothing is lost when it says no.
      if ((this.o.platform ?? process.platform) === "win32") await run(["set", "--unattended=true"], { timeoutMs: WRITE_MS }).catch(() => undefined);
      if (v.state === "ready" || !still()) return v;
      // Without certificates it prints where to allow them, and waits for that or ends with 0: only what is there afterwards counts.
      const served = await run(["serve", "--bg", String(port)], { timeoutMs: WRITE_MS, until: CONSENT });
      const url = CONSENT.exec(served.out)?.[0];
      v = await this.read(port);
      if (v.state === "https" && url) return { ...v, url };
      return v.state === "not_served" || v.state === "https" ? (url ? { ...v, state: "https", url } : failed(served)) : v;
    } catch (e) {
      return { ...v, error: e instanceof Error ? e.message : String(e) };
    }
  }

  async disconnect(port: number, still: () => boolean = () => true): Promise<boolean> {
    const exe = this.find();
    if (!exe) return true;
    const run = this.run(exe);
    const ours = async () => Object.entries((await this.json<ServeConfig>(run, ["serve", "status"])).Web ?? {}).some(([at, w]) => at.endsWith(":443") && leadsTo(w.Handlers?.["/"]?.Proxy, port));
    if (!(await ours())) return true;
    if ((await this.json<Status>(run, ["status"])).BackendState !== "Running") return false;
    if (!still()) return true;
    const r = await run(["serve", "--https=443", "--set-path=/", "off"], { timeoutMs: WRITE_MS });
    if (await ours()) throw new Error(reason(r));
    return true;
  }

  open(): void {
    const exe = this.find();
    if (!exe) return;
    if (this.o.openApp) return this.o.openApp(exe);
    const [cmd, args] = process.platform === "win32" ? [path.join(path.dirname(exe), "tailscale-ipn.exe"), []] : process.platform === "darwin" ? ["/usr/bin/open", ["-a", "Tailscale"]] : [null, []];
    if (!cmd) return;
    const app = spawn(cmd, args as string[], { detached: true, stdio: "ignore" });
    app.once("error", (e) => console.error(`[core] tailscale: ${e.message}`));
    app.unref();
  }
}

export interface NetKeeperOptions {
  port: () => number;
  /** Nothing is led to a port that is not 5ilence's. */
  listening: () => boolean;
  /** What it shows is different now. */
  changed: () => void;
  /** What the user had asked for is done. */
  ready?: () => void;
  /** While the user is at it (installs, signs in, allows certificates), and otherwise. */
  soonMs?: number;
  laterMs?: number;
  /** How long the user may take for that before it is only looked at now and then. */
  patienceMs?: number;
}

/**
 * Brings Tailscale to what the user wanted last. One run at a time and no queue: a switch that is flipped quickly counts once, the
 * way it stands at the end, and nobody waits for Tailscale to hear that the switch was flipped.
 */
export class NetKeeper {
  private want: "on" | "off" | null = null;
  /** The user clicked: writing is allowed until it is ready. In memory only, so opening Studio never turns on what the user turned off. */
  private asked = 0;
  /** Nothing has come of that click yet. Later rounds go on behind what the panel shows, so that it does not flicker. */
  private fresh = false;
  private view: NetView | null = null;
  private busy = false;
  private again = false;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private lookedAt = 0;
  /** How many looks in a row found the same state. */
  private same = 0;
  private turn = 0;

  constructor(
    private readonly ts: Tailscale,
    private readonly o: NetKeeperOptions,
  ) {}

  /** What is known; null: not looked yet. */
  now(): (NetView & { working: boolean }) | null {
    return this.view && { ...this.view, working: this.busy && this.fresh };
  }

  /** `byUser`: a click, now. Off is cleaned up in any case: nothing may lead to a closed port. */
  set(on: boolean, byUser: boolean): void {
    this.want = on ? "on" : "off";
    this.turn++;
    if (!on) this.asked = 0;
    else if (byUser) this.asked = Date.now();
    this.fresh = on && byUser;
    this.kick();
  }

  /** The panel is open: look again, unless that was just done. */
  look(): void {
    if (this.want === "on" && !this.busy && Date.now() - this.lookedAt > 1000) this.kick();
  }

  open(): void {
    this.asked = Date.now();
    this.ts.open();
    this.kick();
  }

  stop(): void {
    this.want = null;
    this.turn++;
    this.clear();
  }

  private clear(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  private kick(): void {
    this.clear();
    this.again = true;
    if (!this.busy) void this.run();
  }

  private async round(still: () => boolean): Promise<NetView> {
    const port = this.o.port();
    const act = this.asked > 0 && this.o.listening();
    if (act && !this.fresh) {
      const seen = await this.ts.read(port);
      // Turned off since the click, by the user in Tailscale's own window: that is not undone.
      if (seen.state === "off") this.asked = 0;
      // The user has the link to allow certificates: asking for another every 3 seconds is of no use, until they have used it.
      if (seen.state === "off" || (seen.state === "https" && this.view?.url)) return seen;
    }
    return act ? this.ts.connect(port, still) : this.ts.read(port);
  }

  private async run(): Promise<void> {
    this.busy = true;
    if (this.fresh) this.o.changed();
    while (this.again && this.want) {
      this.again = false;
      const turn = this.turn;
      const still = () => this.turn === turn && this.want !== null && (this.want === "off" || this.o.listening());
      if (this.want === "off") {
        await this.ts.disconnect(this.o.port(), still).catch((e: Error) => console.error(`[core] tailscale: ${e.message}`));
        if (this.turn === turn) this.view = null;
        continue;
      }
      const clicked = this.fresh;
      const v = await this.round(still).catch((e: Error): NetView => ({ state: "error", error: e.message }));
      this.lookedAt = Date.now();
      if (this.turn !== turn) continue;
      const { state, url, error } = this.view ?? {};
      // What only a write can say (the link, the refusal) holds until something changes or the user tries again.
      this.same = v.state === state ? this.same + 1 : 0;
      const { address, phone } = this.view ?? {};
      this.view = v.state === state && !clicked ? { ...(url ? { url } : {}), ...(error ? { error } : {}), ...v } : v;
      // One look that failed does not change where this computer is: the phone may be asking right now.
      if (v.state === "error" && address && !v.address) this.view = { ...this.view, address, ...(phone ? { phone } : {}) };
      this.fresh = false;
      // Tailscale said no: asking it every 3 seconds changes nothing, the user can.
      if (v.error && v.state !== "error") this.asked = 0;
      if (v.state === "ready" && this.asked) {
        this.asked = 0;
        this.o.ready?.();
      }
    }
    this.busy = false;
    if (this.want === "on") {
      // Without a click too when it may just be starting, as after signing in to Windows; not for ever.
      const settling = this.same < 20 && (this.view?.state === "starting" || this.view?.state === "error" || this.view?.state === "signed_out");
      const soon = settling || (this.asked > 0 && Date.now() - this.asked < (this.o.patienceMs ?? 10 * 60_000));
      this.timer = setTimeout(() => this.kick(), soon ? (this.o.soonMs ?? 3_000) : (this.o.laterMs ?? 60_000));
      this.timer.unref?.();
    }
    this.o.changed();
  }
}
