// Start one AI behind the wall with everything it needs, stdio passed through.
//   node trial/cli.mjs <claude|codex|agy> [arguments…]      e.g. node trial/cli.mjs codex login
// The proxy runs inside this process for as long as the AI does.
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { appendFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { HOSTS } from "./hosts.mjs";
import { createProxy } from "./proxy.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const TOOLS = "C:\\ProgramData\\silence-sbx\\tools";
export const EXE = {
  claude: `${TOOLS}\\claude\\claude.exe`,
  codex: `${TOOLS}\\npm\\codex\\node_modules\\@openai\\codex-win32-x64\\vendor\\x86_64-pc-windows-msvc\\bin\\codex.exe`,
  agy: `${TOOLS}\\agy\\agy.exe`,
};
export const PORT = 47616;
export const LOG = path.join(tmpdir(), "silence-sandbox-proxy.jsonl");
const sandbox = process.env.SBX_EXE ?? path.join(here, "../target/release/silence-sandbox.exe");

/** Options and command for `silence-sandbox run`. */
export function runArgs(cli, args, { password, cwd, serve = false }) {
  const env = {
    HTTPS_PROXY: `http://job:${password}@127.0.0.1:${PORT}`,
    HTTP_PROXY: `http://job:${password}@127.0.0.1:${PORT}`,
    NO_PROXY: "127.0.0.1,localhost",
    npm_config_registry: `http://127.0.0.1:${PORT}/npm/`,
    pnpm_config_registry: `http://127.0.0.1:${PORT}/npm/`,
    ELECTRON_MIRROR: `http://127.0.0.1:${PORT}/gh/electron/electron/releases/download/`,
    ...(cli === "codex" ? { CODEX_HOME: "C:\\Users\\silence-sbx\\.codex" } : {}), // it ignores USERPROFILE; T-280.2 moves this into the sandbox home
    ...(cli === "agy" ? { AGY_CLI_FORCE_FILE_TOKEN_STORAGE: "true" } : {}),
  };
  return ["run", ...(serve ? ["--serve"] : []), ...(cwd ? ["--cwd", cwd] : []), "--path", `D:\\Git-work\\Git\\cmd;C:\\Program Files\\nodejs;${TOOLS}\\bin`, ...Object.entries(env).flatMap(([k, v]) => ["--env", `${k}=${v}`]), "--", EXE[cli], ...args];
}

export async function withProxy(cli, work) {
  const password = randomBytes(18).toString("base64url");
  const server = await createProxy({ port: PORT, password, allow: HOSTS[cli], log: (e) => appendFileSync(LOG, `${JSON.stringify({ t: new Date().toISOString(), cli, ...e })}\n`) });
  try {
    return await work(password);
  } finally {
    server.closeAllConnections();
    server.close();
  }
}
export const start = (args, stdio) => spawn(sandbox, args, { stdio, windowsHide: true });

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const [cli, ...args] = process.argv.slice(2);
  if (!EXE[cli]) {
    console.error("usage: node trial/cli.mjs <claude|codex|agy> [arguments]");
    process.exit(2);
  }
  process.exitCode = await withProxy(cli, (password) => new Promise((ok) => start(runArgs(cli, args, { password }), "inherit").on("exit", (code) => ok(code ?? 1))));
}
