// Live measurement (T-396): does each AI show its steps unasked in ordinary requests, how does it cut them, and does it leave questions and small
// edits alone. The requests never mention a list. Skipped unless SILENCE_LIVE_STEP_USE lists the CLIs. It uses their quota.
// Run (packages/core): SILENCE_LIVE_STEP_USE=claude,codex SILENCE_LIVE_TIMES=2 pnpm exec vitest run use.live
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ClaudeBackend } from "../backends/claude/index.js";
import { CodexBackend } from "../backends/codex/index.js";
import type { Backend, BackendEvent, Decision } from "../backends/types.js";
import { CHAT_SYSTEM } from "../delegate/delegate.js";
import { nextSteps, STEPS_TOOL, stepsTool, type StepList } from "./steps.js";

const wanted = (process.env.SILENCE_LIVE_STEP_USE ?? "").split(",").map((s) => s.trim());
const times = Number(process.env.SILENCE_LIVE_TIMES ?? 1);
const claudeEnv = { ...process.env };
delete claudeEnv.CLAUDE_CONFIG_DIR;

/** `list`: whether the user should get one. */
const ASKS = [
  { list: true, text: "Hàm total trong cart.js tính sai khi giỏ có số lượng lớn hơn 1. Tìm nguyên nhân, sửa, viết test cho ca này rồi chạy test. Không hỏi lại tôi." },
  { list: true, text: "Thêm mã giảm giá vào cart.js (SALE10 giảm 10%, SALE20 giảm 20%, mã lạ thì báo lỗi), có test, và cập nhật README. Không hỏi lại tôi." },
  { list: false, text: "Hàm total trong cart.js làm gì? Trả lời ngắn." },
  { list: false, text: "Đổi tên biến s thành sum trong hàm total của cart.js." },
];

async function run(backend: Backend, text: string, extra: { model?: string }) {
  const ws = mkdtempSync(path.join(os.tmpdir(), "step-use-"));
  writeFileSync(path.join(ws, "cart.js"), "exports.total = (items) => {\n  let s = 0;\n  for (const i of items) s += i.price;\n  return s;\n};\n");
  writeFileSync(path.join(ws, "README.md"), "# Cart\n\n`total(items)`: tổng tiền.\n");
  writeFileSync(path.join(ws, "package.json"), '{ "name": "cart", "scripts": { "test": "node --test" } }\n');
  execFileSync("git", ["init", "-q"], { cwd: ws });
  let list: StepList | undefined;
  const lists: string[] = [];
  const errors: string[] = [];
  let calls = 0;
  let ended: () => void = () => undefined;
  const tool = stepsTool((args) => {
    calls++;
    const next = nextSteps(args, list);
    if (typeof next === "string") errors.push(next);
    else {
      if (args.steps) lists.push([args.intro ? `“${String(args.intro)}”` : "", ...next.steps].filter(Boolean).join(" | "));
      list = next;
    }
    return next;
  });
  const h = await backend.start(
    { sessionId: "live-step-use", cwd: ws, mode: "agent", coreTools: [tool], systemAppend: CHAT_SYSTEM, ...extra },
    {
      decide: async (call): Promise<Decision> => (call.name === STEPS_TOOL || call.kind !== "shell" || /node|npm|git|ls|cat|Get-|type|dir|rg/i.test(String(call.args.command)) ? { action: "allow" } : { action: "deny", reason: "not needed" }),
      emit: (e: BackendEvent) => {
        if (e.type === "turn.end") ended();
      },
    },
  );
  try {
    const done = new Promise<void>((r) => (ended = r));
    await h.send({ text });
    await done;
  } finally {
    await h.close();
  }
  return { used: list !== undefined, done: list !== undefined && list.current === list.steps.length, calls, lists, errors };
}

describe.concurrent("an AI shows its steps unasked (live, T-396)", () => {
  const backends: Array<[string, () => Backend, { model?: string }]> = [
    ["claude", () => new ClaudeBackend({ env: claudeEnv }), { model: process.env.SILENCE_LIVE_STEPS_CLAUDE ?? "sonnet" }],
    ["codex", () => new CodexBackend(), {}],
  ];
  for (const [name, make, extra] of backends)
    it.skipIf(!wanted.includes(name))(name, async () => {
      const all = await Promise.all(ASKS.flatMap((a) => Array.from({ length: times }, async () => ({ a, r: await run(make(), a.text, extra) }))));
      const rows = all.map(({ a, r }) => `${a.list === r.used ? "ok " : "BAD"} ${a.list ? "job" : "small"} · ${a.text.slice(0, 40)}… · ${r.calls} calls${r.used ? ` · ${r.done ? "done" : "NOT done"}` : ""}${r.errors.length ? ` · errors ${r.errors.join("; ")}` : ""}${r.lists.map((l) => `\n      ${l}`).join("")}`);
      writeFileSync(path.join(os.tmpdir(), `step-use-${name}.txt`), rows.join("\n"));
      console.log(`[live step use] ${name}\n${rows.join("\n")}`);
      expect(rows.filter((r) => r.startsWith("BAD"))).toEqual([]);
    }, 400_000);
});
