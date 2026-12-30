// The lines a turn leaves in the chat while it thinks and once it ends (moved out of `App.tsx`).
import type { ReplyOffer } from "./types";
import { briefFromNarrations, briefFromThinkingBody, isPlanningVerb, narrateFromLine, narrateToPast, newCheckpointId, parseNarrateLegacy, thinkingLiveStep, type NarrateStep } from "./chatMeta";
import type { ChatLine, CheckpointFile } from "./models";

export function appendTurnMeta(
  lines: ChatLine[],
  startMs: number,
  turnFiles: CheckpointFile[],
  replies?: ReplyOffer,
): ChatLine[] {
  const at = Date.now();
  const ms = startMs > 0 ? Math.max(0, at - startMs) : 0;
  /* Luôn ghi worked khi finalize — tránh Worked for — */
  const worked: ChatLine = { kind: "worked", ms: Math.max(ms, 1), at, ...(replies ? { replies } : {}) };

  const turnSlice = lines.slice(
    (() => {
      for (let i = lines.length - 1; i >= 0; i--) {
        if (lines[i].kind === "user") return i + 1;
      }
      return 0;
    })(),
  );
  const narrations: NarrateStep[] = turnSlice
    .filter((l): l is Extract<ChatLine, { kind: "narrate" }> => l.kind === "narrate")
    .map((l) => (l.verb ? { verb: l.verb, detail: l.detail } : parseNarrateLegacy(l.text ?? "")))
    .filter((s) => !isPlanningVerb(s.verb) && !/^Thinking$/i.test(s.verb) && !/^Thought$/i.test(s.verb));
  const pastNarrations = narrations.map(narrateToPast);
  const existingThought = [...turnSlice]
    .reverse()
    .find((l): l is Extract<ChatLine, { kind: "thought" }> => l.kind === "thought");
  const body = existingThought?.body?.trim() ?? "";
  const thoughtMs = existingThought?.ms;
  const brief =
    (body ? briefFromThinkingBody(body) : "") ||
    (existingThought?.brief &&
    existingThought.brief.trim() &&
    !/^Thought$/i.test(existingThought.brief.trim())
      ? existingThought.brief.trim()
      : "") ||
    briefFromNarrations(pastNarrations);
  const hasThought = Boolean(body) || (thoughtMs != null && thoughtMs >= 400);
  const thoughtLine: ChatLine | null = hasThought
    ? {
        kind: "thought",
        brief: brief || (thoughtMs != null ? `Thought ${Math.max(1, Math.round(thoughtMs / 1000))}s` : "Thought briefly"),
        body: body || undefined,
        ms: thoughtMs,
      }
    : null;

  const checkpoint: ChatLine = {
    kind: "checkpoint",
    id: newCheckpointId(),
    at,
    label: "Checkpoint",
    files: turnFiles.map((f) => ({ ...f })),
  };

  let userIdx = -1;
  for (let i = lines.length - 1; i >= 0; i--) {
    if (lines[i].kind === "user") {
      userIdx = i;
      break;
    }
  }
  /* Past hóa bước thật; drop Planning/Thinking/Thought narrate; Thought chỉ qua thoughtLine */
  const normalized = lines.flatMap((l, i): ChatLine[] => {
    if (userIdx >= 0 && i <= userIdx) return [l];
    if (l.kind === "thought" || l.kind === "worked" || l.kind === "checkpoint") return [];
    if (l.kind !== "narrate") return [l];
    const step = l.verb ? narrateFromLine(l) : parseNarrateLegacy(l.text ?? "");
    if (isPlanningVerb(step.verb) || /^Thinking$/i.test(step.verb) || /^Thought$/i.test(step.verb)) return [];
    return [{ kind: "narrate", ...narrateToPast(step) }];
  });
  const meta: ChatLine[] = thoughtLine ? [worked, thoughtLine, checkpoint] : [worked, checkpoint];
  if (userIdx < 0) return [...normalized, ...meta];
  return [...normalized.slice(0, userIdx + 1), ...meta, ...normalized.slice(userIdx + 1)];
}

export function upsertThinkingNarrate(lines: ChatLine[]): ChatLine[] {
  const next = [...lines];
  const last = next[next.length - 1];
  const live = thinkingLiveStep();
  if (last?.kind === "narrate" && (isPlanningVerb(last.verb) || /^Thinking$/i.test(last.verb ?? ""))) {
    next[next.length - 1] = { kind: "narrate", verb: live.verb, detail: live.detail };
    return next;
  }
  if (last?.kind === "narrate" && /^Thought$/i.test(last.verb ?? "")) {
    return next;
  }
  next.push({ kind: "narrate", verb: live.verb, detail: live.detail });
  return next;
}

export function appendThinkingText(lines: ChatLine[], text: string, startedAt: number): ChatLine[] {
  const next = upsertThinkingNarrate(lines);
  const ms = Math.max(0, Date.now() - startedAt);
  for (let i = next.length - 1; i >= 0; i--) {
    const l = next[i];
    if (l.kind === "thought") {
      next[i] = {
        kind: "thought",
        brief: briefFromThinkingBody((l.body ?? "") + text) || l.brief,
        body: (l.body ?? "") + text,
        ms,
      };
      return next;
    }
    if (l.kind === "user") break;
  }
  next.push({
    kind: "thought",
    brief: briefFromThinkingBody(text) || "Thinking",
    body: text,
    ms,
  });
  return next;
}

export function sealThoughtMs(lines: ChatLine[], startedAt: number): ChatLine[] {
  if (!startedAt) return lines;
  const ms = Math.max(0, Date.now() - startedAt);
  const next = [...lines];
  for (let i = next.length - 1; i >= 0; i--) {
    const l = next[i];
    if (l.kind === "thought") {
      next[i] = { ...l, ms: l.ms && l.ms > ms ? l.ms : ms };
      return next;
    }
    if (l.kind === "user") break;
  }
  if (ms >= 400) {
    next.push({ kind: "thought", brief: "Thought", ms });
  }
  return next;
}
