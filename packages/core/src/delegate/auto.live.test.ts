// Live check that the AI of a chat hands wide reading to the AI of the role by itself, and only that (T-414): through the whole core, on a
// throwaway repository with a dozen small files. Skipped unless SILENCE_LIVE_DELEGATE lists the AIs that run the chat; the children are
// Claude's cheapest model. It uses their quota.
// Run (packages/core): SILENCE_LIVE_DELEGATE=claude,codex pnpm exec vitest run delegate/auto.live
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { RpcClient } from "../api/jsonrpc.js";
import { memoryPair } from "../api/transport.js";
import { ClaudeBackend } from "../backends/claude/index.js";
import { CodexBackend } from "../backends/codex/index.js";
import { createCoreWithSessions } from "../core.js";
import type { ClientEvent } from "../sessions/manager.js";
import { ChatLog } from "../store/chatLog.js";

const wanted = (process.env.SILENCE_LIVE_DELEGATE ?? "").split(",").map((s) => s.trim()).filter(Boolean);
// vitest.config.ts points CLAUDE_CONFIG_DIR at an empty folder for unit tests; a live run needs the real login.
const claudeEnv = { ...process.env };
delete claudeEnv.CLAUDE_CONFIG_DIR;
const tmp = (p: string) => mkdtempSync(path.join(os.tmpdir(), p));

/** A shop of 4 areas with 6 files each, where an order passes through all of them. */
function shop(): string {
  const ws = tmp("auto-ws-");
  const areas = { cart: ["add", "remove", "total", "discount", "limits", "store"], order: ["create", "check", "state", "cancel", "history", "events"], pay: ["charge", "refund", "retry", "log", "currency", "gateway"], ship: ["label", "rates", "pickup", "track", "address", "notify"] };
  for (const [area, files] of Object.entries(areas)) {
    mkdirSync(path.join(ws, "src", area), { recursive: true });
    files.forEach((f, i) => {
      const next = files[i + 1];
      const lines = Array.from({ length: 25 }, (_, k) => `  // ${area}/${f}: step ${k + 1} of the ${f} rules\n  value = value + ${k % 3};`).join("\n");
      writeFileSync(path.join(ws, "src", area, `${f}.js`), `${next ? `import { ${next} } from "./${next}.js";\n` : ""}export function ${f}(value) {\n${lines}\n  if (value < 0) throw new Error("${area}-${f}-failed");\n  return ${next ? `${next}(value)` : "value"};\n}\n`);
    });
  }
  const git = (...a: string[]) => execFileSync("git", a, { cwd: ws });
  git("init", "-q");
  git("add", ".");
  git("-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "init");
  return ws;
}

const WIDE = "Explain for a new colleague how cart, order, pay and ship each work under src: for every one of the four areas the chain of calls, every error it can throw and in which file. Do not change anything.";
const NARROW = "In src/cart/total.js, which error can be thrown? One sentence.";

describe.skipIf(!wanted.length).concurrent("reading handed over by itself (live)", { timeout: 420_000 }, () => {
  it.each(wanted)("%s hands over reading, not the narrow question, and its answers do not taint the chat", async (cli) => {
    const dataDir = tmp("auto-data-");
    writeFileSync(path.join(dataDir, "roles.json"), JSON.stringify({ research: { cli: "claude", model: "haiku", auto: true } }));
    const core = createCoreWithSessions({ host: "test", dataDir, home: tmp("auto-home-"), sessions: { backends: { claude: new ClaudeBackend({ env: claudeEnv }), codex: new CodexBackend() }, listExternal: async () => [] } });
    const [a, b] = memoryPair();
    core.server.attach(a);
    const client = new RpcClient(b);
    const events: ClientEvent[] = [];
    const at = Date.now();
    const times: string[] = [];
    client.onNotification((m, p) => {
      if (m !== "session.event") return;
      const e = (p as { event: ClientEvent }).event;
      events.push(e);
      // Nobody is there: a command the core asks about (one it cannot read) is refused, and the AI finds another way.
      if (e.type === "permission") void client.call("session.permission", { session_id, request_id: e.request_id, allow: false });
      if (["children", "tool_start", "tool_end", "permission", "done", "error"].includes(e.type)) times.push(`${Math.round((Date.now() - at) / 1000)}s ${e.type}${e.type === "tool_start" || e.type === "tool_end" ? ` ${e.name}` : e.type === "children" ? ` ${e.children.length}` : ""}`);
    });
    const { session_id } = await client.call<{ session_id: string }>("session.create", { workspace: shop(), backend: cli, permission: "auto", worktree: "off", ...(cli === "claude" ? { model: "sonnet" } : {}) });
    const ask = async (text: string) => {
      const from = events.length;
      await client.call("session.prompt", { session_id, text });
      for (let i = 0; i < (Number(process.env.WAIT_S ?? 240) * 10) && !events.slice(from).some((e) => e.type === "done"); i++) await new Promise((r) => setTimeout(r, 100));
      const seen = events.slice(from);
      if (!seen.some((e) => e.type === "done")) throw new Error(`no end of the turn: ${times.join(", ")}`);
      const calls = seen.flatMap((e) => (e.type === "tool_start" ? [e.name] : []));
      const atOnce = Math.max(0, ...seen.flatMap((e) => (e.type === "children" ? [e.children.length] : [])));
      return { seen, calls, atOnce, cards: seen.flatMap((e) => (e.type === "permission" ? [(e.risk as { codes?: string[] } | undefined)?.codes ?? []] : [])), done: seen.find((e) => e.type === "done") };
    };
    const narrow = await ask(NARROW);
    const wide = await ask(WIDE);
    // Codex reads two dozen small files with one command, so whether it can run several at once is seen only when it is told to.
    const told = wide.calls.includes("delegate") ? undefined : await ask("Give src/cart and src/pay to `delegate` as two research tasks at the same time, and sum up the answers in two lines.");
    const command = await ask("Run `node --version` and tell me what it says.");
    const log = await new ChatLog(dataDir).read(session_id);
    const count = (r: { calls: string[] }) => Object.fromEntries([...new Set(r.calls)].map((n) => [n, r.calls.filter((x) => x === n).length]));
    console.log(`[live delegate] ${cli}\n${JSON.stringify({ narrow: count(narrow), wide: count(wide), atOnce: (told ?? wide).atOnce, told: told && count(told), command: count(command), cards: [narrow.cards, wide.cards, command.cards], dispatches: log.filter((r) => r.type === "dispatch"), ends: log.filter((r) => r.type === "dispatch_end").map((r) => [(r as { ok: boolean }).ok, (r as { ms: number }).ms]), taint: log.filter((r) => r.type === "taint"), times: times.join(", "), errors: events.filter((e) => e.type === "error") }, null, 1)}`);
    const children = log.filter((r) => r.type === "dispatch");
    await client.call("session.close", { session_id }).catch(() => undefined);
    expect(narrow.calls).not.toContain("delegate");
    expect(children.length).toBeGreaterThan(0);
    for (const c of children) expect(c).toMatchObject({ cli: "claude", model: "haiku", role: "research", ...(told ? {} : { asked: "self" }) });
    if (cli === "claude") expect([told, wide.atOnce > 1]).toEqual([undefined, true]);
    expect(log.some((r) => r.type === "taint")).toBe(false);
    expect(command.calls).toContain("shell");
    expect([narrow, wide, command].flatMap((r) => r.cards.flat())).not.toContain("TAINTED_CONTEXT");
  });
});
