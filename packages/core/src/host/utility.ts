// Entry point when Studio starts the core with Electron's `utilityProcess.fork`.
// Studio posts `{ type: "connect" }` with a MessagePortMain; each port is one client.
// Runs as plain Node inside Electron; must not import "electron".
import { writeSync } from "node:fs";
import { createCore } from "../core.js";
import { portTransport, type PortLike } from "../api/transport.js";
import { fakeAiSessions } from "../testing/fakeClaude.js";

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
const server = createCore({
  host: fakeAi ? "electron-utility+fake-ai" : "electron-utility",
  ...(fakeAi ? { sessions: fakeAiSessions() } : {}),
  ...(remoteWebDir ? { remoteWebDir } : {}),
  ...(remotePort ? { remotePort } : {}),
});

parentPort.on("message", (e) => {
  const msg = e.data as { type?: string } | undefined;
  if (msg?.type === "connect" && e.ports[0]) {
    server.attach(portTransport(e.ports[0]));
  }
});

parentPort.postMessage({ type: "ready", pid: process.pid });
