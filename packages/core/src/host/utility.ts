// Entry point when Studio starts the core with Electron's `utilityProcess.fork`.
// Studio posts `{ type: "connect" }` with a MessagePortMain; each port is one client.
// Runs as plain Node inside Electron; must not import "electron".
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
