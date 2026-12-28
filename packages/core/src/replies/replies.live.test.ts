// Live check that each CLI offers replies by itself when its answer leaves something to choose, and none when it does not (T-390).
// Skipped unless SILENCE_LIVE_REPLIES lists the CLIs. It uses their quota.
// Run (packages/core): SILENCE_LIVE_REPLIES=claude,codex pnpm exec vitest run replies.live
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { AgyBackend } from "../backends/agy/index.js";
import { ClaudeBackend } from "../backends/claude/index.js";
import { CodexBackend } from "../backends/codex/index.js";
import type { Backend, BackendEvent, Decision } from "../backends/types.js";
import { CHAT_SYSTEM } from "../delegate/delegate.js";
import { classify } from "../risk/classify.js";
import { checkReplies } from "./check.js";
import { repliesTool } from "./replies.js";

const wanted = (process.env.SILENCE_LIVE_REPLIES ?? "").split(",").map((s) => s.trim());
// vitest.config.ts points CLAUDE_CONFIG_DIR at an empty folder for unit tests; a live run needs the real login.
const claudeEnv = { ...process.env };
delete claudeEnv.CLAUDE_CONFIG_DIR;

const CHOICE = "Đọc cart.js. Mã giảm giá hết hạn thì nên xử lý thế nào? Nêu 2 cách, khuyên một cách, rồi hỏi tôi chọn cách nào. Chưa sửa gì.";
const LATER = "Vậy hàm kiểm tra mã nên đặt tên gì? Nêu 2 tên rồi hỏi tôi chọn tên nào.";
const FACT = "Hàm addItem trong cart.js có làm thay đổi mảng cũ không? Trả lời một câu.";

async function run(backend: Backend, extra: { model?: string } = {}) {
  const ws = mkdtempSync(path.join(os.tmpdir(), "replies-ws-"));
  execFileSync("git", ["init", "-q"], { cwd: ws });
  writeFileSync(path.join(ws, "cart.js"), "exports.addItem = (cart, item) => [...cart, item];\nexports.applyCode = (total, code) => total * (1 - code.percent / 100); // code.expires is not looked at\n");
  let offered: Array<string[] | string> = [];
  let answer = "";
  const log: string[] = [];
  let ended: () => void = () => undefined;
  const tool = repliesTool((args) => {
    const r = checkReplies(args);
    offered.push(r);
    return r;
  });
  const h = await backend.start(
    { sessionId: "live-replies", cwd: ws, mode: "agent", coreTools: [tool], systemAppend: CHAT_SYSTEM, ...extra },
    {
      decide: async (call): Promise<Decision> => {
        // `ownFile`: agy reads what the tool does in a file of its own, which the core lets it (`ownFiles.ts`).
        const v = classify(call.name, call.args, { workspace: ws, tainted: false, mcpReadOnly: false });
        const ok = call.ownFile || (v.tier !== "ask" && call.kind !== "write" && call.kind !== "edit");
        log.push(`${ok ? "·" : "x"} ${call.name}`);
        return ok ? { action: "allow" } : { action: "deny", reason: "not needed for this question" };
      },
      emit: (e: BackendEvent) => {
        if (e.type === "text.delta") answer += e.text;
        if (e.type === "error") answer += `\n! ${e.message}`;
        if (e.type === "turn.end") ended();
      },
    },
  );
  const turn = async (text: string) => {
    [offered, answer] = [[], ""];
    const done = new Promise<void>((r) => (ended = r));
    await h.send({ text });
    await done;
    return { offered, answer };
  };
  try {
    const choice = await turn(CHOICE);
    const fact = await turn(FACT);
    const later = await turn(LATER);
    console.log(`[live replies] ${backend.info.id}\n${log.join("\n")}\n${JSON.stringify(choice.offered)}\n${choice.answer}\n-- fact --\n${JSON.stringify(fact.offered)}\n${fact.answer}\n-- later --\n${JSON.stringify(later.offered)}\n${later.answer}`);
    expect(Array.isArray(choice.offered.at(-1))).toBe(true);
    // The buttons are not all there is: who has none must still see the question.
    expect(choice.answer).toContain("?");
    expect(fact.offered).toEqual([]);
    expect(Array.isArray(later.offered.at(-1))).toBe(true);
  } finally {
    await h.close();
  }
}

describe.concurrent("a CLI offers replies when the user has to choose (live, T-390)", () => {
  it.skipIf(!wanted.includes("claude"))("Claude", () => run(new ClaudeBackend({ env: claudeEnv }), { model: process.env.SILENCE_LIVE_REPLIES_CLAUDE ?? "sonnet" }), 300_000);
  it.skipIf(!wanted.includes("codex"))("Codex", () => run(new CodexBackend()), 300_000);
  it.skipIf(!wanted.includes("agy"))("agy", () => run(new AgyBackend({ dataDir: mkdtempSync(path.join(os.tmpdir(), "replies-agy-")) })), 300_000);
});
