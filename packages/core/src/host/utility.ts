// Entry point when Studio starts the core with Electron's `utilityProcess.fork`.
// Studio posts `{ type: "connect" }` with a MessagePortMain; each port is one client.
// Runs as plain Node inside Electron; must not import "electron".
import { writeSync } from "node:fs";
import { createCoreWithSessions } from "../core.js";
import { portTransport, type PortLike } from "../api/transport.js";
import { TailscaleCli } from "../api/tailscale.js";
import { fakeAgyLogin, fakeAiSessions } from "../testing/fakeClaude.js";
import { FakeTailscale } from "../testing/fakeTailscale.js";
import { Vault } from "../accounts/vault.js";
import { StopTimes } from "./stopTimes.js";

/** Before Studio cuts the core off (`CORE_STOP_MS`, 3 s): a quit that slow says what it waits for. */
const STOP_LATE_MS = 2_000;

interface ParentPort {
  on(event: "message", cb: (e: { data: unknown; ports: PortLike[] }) => void): void;
  postMessage(msg: unknown): void;
}

const parentPort = (process as unknown as { parentPort?: ParentPort }).parentPort;
if (!parentPort) {
  console.error("[core] no parentPort: this entry must be started with utilityProcess.fork");
  process.exit(2);
}

// Electron 37+ only warns on an unhandled rejection in a utility process; plain Node ends the process.
// Keep ending it: Studio's supervisor then shows the notice and restarts a clean core (T-155), instead
// of a core that runs on in an unknown state. Like Node, leave it to another listener when one exists.
// Written synchronously: process.exit() is immediate here.
process.on("unhandledRejection", (reason) => {
  if (process.listenerCount("unhandledRejection") > 1) return;
  writeSync(2, `[core] unhandled rejection, exiting: ${reason instanceof Error ? reason.stack : String(reason)}\n`);
  process.exit(1);
});

// Studio end-to-end tests (T-151) swap the Claude CLI for a scripted fake; unset, nothing changes.
const fakeAi = process.env.SILENCE_E2E_FAKE_AI === "1";
// The host name tells tests (and core.info readers) that the AI is fake.
// The phone web app's folder (T-015.2), set by Studio main when it forks this process.
const remoteWebDir = process.env.SILENCE_REMOTE_WEB || undefined;
// Tests only: another port for the remote channel, so an e2e run does not collide with the user's Studio.
const remotePort = Number(process.env.SILENCE_REMOTE_PORT) || undefined;
// Tailscale has one setting for the whole computer, so only the user's own Studio may touch it (T-345): the real AI, the default
// data folder, the usual port. Tests get a scripted one when they ask for it.
const fakeNet = process.env.SILENCE_E2E_TAILSCALE;
const ownStudio = !fakeAi && !process.env.SILENCE_CORE_DATA && !remotePort && process.env.SILENCE_TAILSCALE !== "off";
const tailscale = fakeAi ? (fakeNet ? new FakeTailscale(fakeNet) : undefined) : ownStudio ? new TailscaleCli() : undefined;
// Key of the saved accounts (T-227): Studio main posts it before `connect`; never in the environment,
// which the CLIs inherit.
const vault = new Vault();
const { server, sessions, jobs, mcp, ais, runs } = createCoreWithSessions({
  vault,
  host: fakeAi ? "electron-utility+fake-ai" : "electron-utility",
  ...(fakeAi ? { sessions: fakeAiSessions() } : {}),
  ...(fakeAi
    ? { accounts: { ...(process.env.SILENCE_E2E_AGY ? { loginSpawn: fakeAgyLogin(process.env.SILENCE_E2E_AGY) } : {}), ...(process.env.SILENCE_E2E_LOOKS ? { looks: [process.env.SILENCE_E2E_LOOKS] } : {}) } }
    : {}),
  ...(remoteWebDir ? { remoteWebDir } : {}),
  ...(remotePort ? { remotePort } : {}),
  ...(tailscale ? { tailscale } : {}),
});

parentPort.on("message", (e) => {
  const msg = e.data as { type?: string; key?: unknown } | undefined;
  if (msg?.type === "vault-key" && typeof msg.key === "string" && /^[0-9a-f]{64}$/.test(msg.key)) {
    vault.setKey(Buffer.from(msg.key, "hex"));
    return;
  }
  // Studio quits (T-279): stop the running chats first, a CLI cut off mid-turn can leave its command running.
  // Studio bounds the wait and then kills this process.
  if (msg?.type === "shutdown") {
    const times = new StopTimes();
    // Through Studio: what this process writes to its own output does not reach Studio's log on Windows (T-335).
    const report = (done: boolean) => parentPort.postMessage({ type: "stopping", done, ms: times.ms(), parts: times.text() });
    const late = setTimeout(() => report(false), STOP_LATE_MS);
    void Promise.all([sessions.shutdown(times), times.watch("away jobs", jobs.shutdown()), times.watch("MCP servers", mcp.shutdown()), times.watch("check of an AI", ais.shutdown()), times.watch("commands from cards", runs.shutdown())])
      .catch((err: unknown) => console.error("[core] shutdown:", err instanceof Error ? err.message : String(err)))
      .finally(() => {
        clearTimeout(late);
        report(true);
        // A message sent right before the exit is lost now and then.
        setTimeout(() => process.exit(0), 50);
      });
    return;
  }
  if (msg?.type === "connect" && e.ports[0]) {
    server.attach(portTransport(e.ports[0]));
  }
});

parentPort.postMessage({ type: "ready", pid: process.pid });
// Chats cut off by a crash, a power cut or a quit (T-359).
void sessions.checkCutOffs();
// Chats that wait for a usage limit go on by themselves, also those whose time came while 5ilence was closed (T-415.1).
sessions.limits.start();
// What a job cut off by a crash or a power cut left in the sandbox (T-280.3); does nothing when there is none.
jobs.recover().catch((e: unknown) => console.error("[core] away job:", e instanceof Error ? e.message : String(e)));
