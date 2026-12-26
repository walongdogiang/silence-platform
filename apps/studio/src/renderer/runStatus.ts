import { fmtTok } from "./contextUsage";
import type { MsgKey, T } from "./i18n";

/**
 * Đồng hồ + bộ đếm của lượt đang chạy (run pulse). Thuần, không React — spec: `docs/frontend/status.md`.
 * `cost` từ Engine phát mỗi model call; một lượt có nhiều call nên ở đây cộng dồn.
 */
export type RunMeter = {
  startedAt: number;
  inputTokens: number;
  outputTokens: number;
  usd: number;
  /** User đã bấm Stop, đang chờ `done{stop:"abort"}`. */
  stopping: boolean;
  /** Claude không nối được hoặc quá tải và đang tự thử lại (T-306). */
  retry?: Retry;
};

export type Retry = { why: "network" | "overloaded"; attempt: number };

export type RunPhase = "working" | "awaiting_permission" | "awaiting_answer" | "stopping";
/** Lượt đang chờ user: duyệt một việc, hay trả lời câu hỏi của AI. */
export type RunWait = "approval" | "answer" | null;

/** Thẻ quyền đứng trước câu hỏi, như `attention.ts`. */
export const runWait = (perm: unknown, question: unknown): RunWait => (perm ? "approval" : question ? "answer" : null);

export function startRun(now: number): RunMeter {
  return { startedAt: now, inputTokens: 0, outputTokens: 0, usd: 0, stopping: false };
}

export function addCost(
  m: RunMeter | null,
  ev: { input_tokens: number; output_tokens: number; usd: number },
): RunMeter | null {
  if (!m) return m;
  return {
    ...m,
    inputTokens: m.inputTokens + ev.input_tokens,
    outputTokens: m.outputTokens + ev.output_tokens,
    usd: m.usd + ev.usd,
  };
}

/** Sự kiện `retrying` của lõi; `null` = hết thử lại. */
export function setRetry(m: RunMeter | null, retry: Retry | null): RunMeter | null {
  return m && { ...m, retry: retry ?? undefined };
}

export function markStopping(m: RunMeter | null): RunMeter | null {
  return m && !m.stopping ? { ...m, stopping: true } : m;
}

/** Stop thắng permission: đã bấm dừng thì không còn "chờ bạn". */
export function runPhase(m: RunMeter | null, wait: RunWait): RunPhase {
  if (m?.stopping) return "stopping";
  if (wait) return wait === "answer" ? "awaiting_answer" : "awaiting_permission";
  return "working";
}

/** `45s`, `1m 12s`, `1h 3m` — dùng chung cho pulse live và "Worked for". */
export function formatDuration(ms: number): string {
  const sec = Math.max(0, Math.floor(ms / 1000));
  if (sec < 60) return `${sec}s`;
  const min = Math.floor(sec / 60);
  const rem = sec % 60;
  if (min < 60) return rem ? `${min}m ${rem}s` : `${min}m`;
  const hr = Math.floor(min / 60);
  const m = min % 60;
  return m ? `${hr}h ${m}m` : `${hr}h`;
}

const PHASE_LABEL: Record<RunPhase, MsgKey> = {
  working: "run.working",
  awaiting_permission: "run.waiting",
  awaiting_answer: "history.waitingQuestion",
  stopping: "run.stopping",
};

/** Dùng chung với app điện thoại (`remote/chatState.ts`). */
export const RETRY_LABEL: Record<Retry["why"], MsgKey> = { network: "run.retry.network", overloaded: "run.retry.overloaded" };

/** Dòng summary của lượt live: `Working · 1m 12s · 5.9K tokens`. Token = output (model sinh ra). */
export function pulseLabel(m: RunMeter | null, now: number, wait: RunWait, t: T): string {
  const phase = runPhase(m, wait);
  if (!m) return phase === "working" ? t("run.workingDots") : t(PHASE_LABEL[phase]);
  const what = phase === "working" && m.retry ? t(RETRY_LABEL[m.retry.why], { n: m.retry.attempt }) : t(PHASE_LABEL[phase]);
  const parts = [what, formatDuration(now - m.startedAt)];
  if (m.outputTokens > 0) parts.push(t("run.tokens", { n: fmtTok(m.outputTokens) }));
  return parts.join(" · ");
}

/** Tooltip chi tiết: input/output/USD của lượt. */
export function pulseTip(m: RunMeter | null, t: T): string {
  if (!m) return "";
  const usd = m.usd > 0 ? ` · $${m.usd.toFixed(m.usd < 0.01 ? 4 : 2)}` : "";
  return t("run.tip", { input: fmtTok(m.inputTokens), output: fmtTok(m.outputTokens), usd });
}
