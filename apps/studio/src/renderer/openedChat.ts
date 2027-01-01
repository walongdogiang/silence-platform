// Chats the phone made or reopened (T-327.5): the core tells Studio, which adds them to its own list.
import { normalizePick, type ChatPick } from "./chatPick";
import type { ChatLine, ChatThread } from "./models";
import { normalizeReviewers } from "./reviewers";
import type { ChatRecordLite, OpenedChat } from "./types";

/**
 * What a chat held, from the core's records. One line for each message of the user, also one no AI got: Studio names the
 * place of a rewind or a fork by counting them. The steps of the AI are left out.
 */
export function linesOfRecords(records: ChatRecordLite[]): ChatLine[] {
  const lines: ChatLine[] = [];
  let asked = 0;
  let reply: Extract<ChatLine, { kind: "token" }> | null = null;
  for (const r of records) {
    const at = Date.parse(r.ts ?? "") || 0;
    if (r.type === "user") {
      reply = null;
      asked = at;
      lines.push({ kind: "user", text: r.text ?? "", ...(at ? { at } : {}), ...(r.auto ? { auto: true as const } : {}), ...(r.images ? { imageCount: r.images, ...(r.image_from ? { imageFrom: r.image_from } : {}) } : {}) });
    } else if (r.type === "assistant" && r.text) {
      if (reply) reply.text += `\n\n${r.text}`;
      else {
        // Said after the end of the turn: its buttons were about what came before.
        const last = lines.at(-1);
        if (last?.kind === "worked") delete last.replies;
        lines.push((reply = { kind: "token", text: r.text }));
      }
    } else if (r.type === "turn_end") {
      if (reply) lines.push({ kind: "worked", ms: asked && at > asked ? at - asked : 0, at, ...(r.replies ? { replies: r.replies } : {}) });
      reply = null;
    }
  }
  return lines;
}

/** The core has Claude's own names (`opus`); a pick saved before T-034 says `claude-opus@cli`. */
const coreName = (p: ChatPick) => (p.model === "auto" ? "" : p.model.replace(/^claude-(opus|sonnet|haiku|fable)(@(cli|api))?$/, "$1"));

export function openedPick(o: Pick<OpenedChat, "cli" | "model" | "effort">, usual: ChatPick): ChatPick {
  const pick = normalizePick({ cli: o.cli, model: o.model, effort: o.effort });
  return pick.cli === usual.cli && coreName(usual) === (o.model ?? "") ? { ...pick, model: usual.model } : pick;
}

/** The chat for Studio's list. `workspace`: how Studio writes the folder that is open, when it is this chat's. */
export function openedThread(id: string, sessionId: string, o: OpenedChat, at: { workspace: string; title: string; preview: string; now: number; usual: ChatPick }): ChatThread {
  return {
    id,
    sessionId,
    workspace: at.workspace,
    title: at.title,
    preview: at.preview,
    updatedAt: at.now,
    lines: linesOfRecords(o.records ?? []),
    titleSource: "auto",
    started: true,
    ...openedPick(o, at.usual),
    reviewers: normalizeReviewers(o.reviewers),
  };
}

/** Whether lines read from the core may take the place of those shown: they know every message the user sent. */
export const knowsAll = (read: ChatLine[], shown: ChatLine[]): boolean => {
  const said = (xs: ChatLine[]) => xs.filter((l) => l.kind === "user").length;
  return said(read) >= said(shown);
};
