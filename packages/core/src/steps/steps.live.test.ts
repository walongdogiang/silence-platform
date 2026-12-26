// Live check that each CLI keeps the list of steps up to date by itself (T-348): a job of several steps, then a question.
// Skipped unless SILENCE_LIVE_STEPS lists the CLIs. It uses their quota.
// Run (packages/core): SILENCE_LIVE_STEPS=claude,codex,agy pnpm exec vitest run steps.live
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { AgyBackend } from "../backends/agy/index.js";
import { ClaudeBackend } from "../backends/claude/index.js";
import { CodexBackend } from "../backends/codex/index.js";
import type { Backend, BackendEvent, Decision } from "../backends/types.js";
import { classify } from "../risk/classify.js";
import { CHAT_SYSTEM } from "../delegate/delegate.js";
import { nextSteps, STEPS_TOOL, stepsTool, type StepList } from "./steps.js";

const wanted = (process.env.SILENCE_LIVE_STEPS ?? "").split(",").map((s) => s.trim());
// vitest.config.ts points CLAUDE_CONFIG_DIR at an empty folder for unit tests; a live run needs the real login.
const claudeEnv = { ...process.env };
delete claudeEnv.CLAUDE_CONFIG_DIR;

const JOB =
  "Trong thư mục này có cart.js. Hãy: thêm hàm removeItem(cart, id); thêm hàm applyDiscount(total, percent) và chặn percent ngoài 0–100; " +
  "viết cart.test.js bằng node:assert cho cả ba hàm; chạy `node cart.test.js`; viết README.md tả các hàm. Không hỏi lại tôi.";

const UPDATE = /^\d+\/\d+/;

async function run(backend: Backend, extra: { model?: string } = {}) {
  const ws = mkdtempSync(path.join(os.tmpdir(), "steps-ws-"));
  execFileSync("git", ["init", "-q"], { cwd: ws });
  writeFileSync(path.join(ws, "cart.js"), "exports.addItem = (cart, item) => [...cart, item];\n");
  const log: string[] = [];
  let list: StepList | undefined;
  let ended: () => void = () => undefined;
  const tool = stepsTool((args) => {
    const next = nextSteps(args, list);
    if (typeof next === "string") log.push(`ERROR ${next} ${JSON.stringify(args)}`);
    else {
      list = next;
      log.push(`${next.current}/${next.steps.length}${args.steps ? ` ${JSON.stringify(next.steps)}` : ""}`);
    }
    return next;
  });
  const h = await backend.start(
    { sessionId: "live-steps", cwd: ws, mode: "agent", coreTools: [tool], systemAppend: CHAT_SYSTEM, ...extra },
    {
      decide: async (call): Promise<Decision> => {
        // `ownFile`: agy reads what the tool does and its parameters in a file of its own, which the core lets it (`ownFiles.ts`).
        if (call.name === STEPS_TOOL || call.ownFile) return { action: "allow" };
        const v = classify(call.name, call.args, { workspace: ws, tainted: false, mcpReadOnly: false });
        const inside = (call.kind === "write" || call.kind === "edit") && !v.codes.includes("FS_OUTSIDE_WS");
        const tests = call.kind === "shell" && /\bnode(\.exe)?["']? (\.[\\/])?cart\.test\.js\b/.test(String(call.args.command));
        return v.tier !== "ask" || inside || tests ? { action: "allow" } : { action: "deny", reason: "not needed for this job" };
      },
      emit: (e: BackendEvent) => {
        if (e.type === "tool.start" && !e.name.includes(STEPS_TOOL)) log.push(`· ${e.name} ${String(e.args.path ?? e.args.command ?? "").slice(0, 60)}`);
        if (e.type === "error") log.push(`! ${e.message}`);
        if (e.type === "turn.end") ended();
      },
    },
  );
  const turn = async (text: string) => {
    const done = new Promise<void>((r) => (ended = r));
    await h.send({ text });
    await done;
    return log.splice(0);
  };
  try {
    const job = await turn(JOB);
    const after = list;
    const question = await turn("Hàm addItem có làm thay đổi mảng cũ không? Trả lời một câu.");
    console.log(`[live steps] ${backend.info.id}\n${job.join("\n")}\n-- question --\n${question.join("\n")}`);
    return { job, after, question };
  } finally {
    await h.close();
  }
}

function check({ job, after, question }: Awaited<ReturnType<typeof run>>) {
  expect(job.filter((l) => UPDATE.test(l)).length).toBeGreaterThanOrEqual(3);
  expect(after && after.current === after.steps.length).toBe(true);
  expect(question.filter((l) => UPDATE.test(l))).toEqual([]);
}

describe.concurrent("a CLI keeps its list of steps (live, T-348)", () => {
  it.skipIf(!wanted.includes("claude"))("Claude", async () => check(await run(new ClaudeBackend({ env: claudeEnv }), { model: process.env.SILENCE_LIVE_STEPS_CLAUDE ?? "sonnet" })), 400_000);
  it.skipIf(!wanted.includes("codex"))("Codex", async () => check(await run(new CodexBackend())), 400_000);
  it.skipIf(!wanted.includes("agy"))("agy", async () => check(await run(new AgyBackend({ dataDir: mkdtempSync(path.join(os.tmpdir(), "steps-agy-")) }))), 400_000);
});
