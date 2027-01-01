import type { SessionMode } from "./modes";
import type { Effort } from "./effort";
import type { CliId, ErrorInfo, FileBlockedBy, FilePreview, PermissionRisk, ReviewerPick, ReviewerState, ReviewItem, ReplyOffer, StepsView } from "./types";
export type CheckpointFile = { path: string; before: string; after: string };

export type ChatLine =
  /**
   * `images`: data URL ảnh dán (trong bộ nhớ, không vào localStorage); `imageIds`: key ảnh trong
   * IndexedDB (`imageStore.ts`) để mở lại thread; `imageCount`: số ảnh, dùng khi không lấy lại được.
   */
  | { kind: "user"; text: string; images?: string[]; imageIds?: string[]; imageCount?: number; /** Number of the first image in the chat (T-372.16, `imageNumbers.ts`); missing = the AI was told none. */ imageFrom?: number; /** Lúc gửi (ms); tin cũ không có. */ at?: number; /** Tên chương khi lượt này được ghim. */ chapter?: string; /** AI nhận lượt này (T-124); tin cũ không có = Claude. */ cli?: CliId; /** Refused or failed before the core took it: no AI got it (T-405). */ unsent?: true; /** 5ilence sent it itself when a usage limit reset (T-415.1). */ auto?: true }
  | { kind: "token"; text: string }
  | { kind: "tool"; name: string; output: string }
  /**
   * Route of a model call. `slot` set on Auto (`frontier|strong|small`); `model` = short name;
   * `purpose` = `agent`, `plan`, `title`, `subagent:explore`…; `reason` for the tooltip.
   */
  | {
      kind: "route";
      text: string;
      model?: string;
      slot?: string;
      escalated?: boolean;
      reason?: string;
      purpose?: string;
    }
  /** `notice`: something the user did had this result (a merge): said under the turn, never folded into its steps (T-372.6). */
  | { kind: "sys"; text: string; notice?: true }
  /** The agent was refused writing this file (T-218, `file_blocked`): shown under the turn with "Open in VS Code". */
  | { kind: "blocked_file"; path: string; reason: string; by: FileBlockedBy }
  /** `note`: what else the failure cut short, e.g. an approval card that expired (T-107). */
  | { kind: "error"; message: string; info?: ErrorInfo; note?: string }
  /** End of a turn. `replies`: buttons under its answer, while it is the last (T-390). */
  | { kind: "worked"; ms: number; at: number; replies?: ReplyOffer }
  /** The AI's list of steps (`steps` event, T-348), one per turn (`steps.ts`). `current`: index of the one it is on; `steps.length` = all done. */
  | ({ kind: "steps" } & StepsView)
  /** Checks after the turn (TS core, `verify` event). One line per round; `final` = no fix follows. */
  | {
      kind: "verify";
      ok: boolean;
      round: number;
      final: boolean;
      source: "user" | "repo";
      changed: number;
      checks: { command: string; ok: boolean; skipped?: string; ms: number; output: string }[];
    }
  /**
   * Automatic review of the turn (TS core, `review` event, T-103.8); later phases of one `id` replace
   * earlier ones. `reviewers` (T-133): each AI + model and how it went; `reviewer` / `cross` / `fallback`:
   * one-reviewer cards saved before T-133.
   */
  | {
      kind: "review";
      id: string;
      phase: "running" | "fixing" | "done" | "skipped" | "failed";
      reviewers?: ReviewerState[];
      reviewer?: string;
      cross?: boolean;
      fallback?: string;
      reason?: string;
      findings?: ReviewItem[];
      raw?: string;
      /** Calls of the reviewers that needed the user's permission and were refused (T-416). */
      refused?: number;
    }
  | {
      kind: "narrate";
      verb: string;
      detail?: string;
      /** Bước đọc file: gộp Read liên tiếp cùng file (`mergeReadSteps`). */
      file?: string;
      ranges?: [number, number | null][];
      /** Lệnh shell chạy trong sandbox (Tự chủ): Engine gửi trace `sandbox.run`. */
      sandboxed?: boolean;
      /** Lúc bước bắt đầu (ms), chỉ để hiện thời gian bước đang chạy. */
      at?: number;
      /** legacy persist */ text?: string;
    }
  | { kind: "thought"; ms?: number; brief: string; body?: string }
  | { kind: "checkpoint"; id: string; at: number; label: string; files: CheckpointFile[] }
  /** Messages replaced by a summary (`session.summarize`, T-103.13); `turns` = user messages it stands for. */
  | { kind: "summary"; text: string; turns: number; at: number; /** Number after the images the core counts in them (T-372.16). */ imageNext?: number };

export type ChatThread = {
  id: string;
  sessionId: string;
  workspace: string;
  title: string;
  preview: string;
  updatedAt: number;
  lines: ChatLine[];
  /** Thread gốc nếu đây là Fork Chat */
  forkedFromId?: string;
  /** auto = cắt từ prompt (tạm); ai = Engine sinh (`chat.title`); user = đổi tên tay. ai/user không bị ghi đè. */
  titleSource?: "auto" | "ai" | "user";
  /** Ghim lên nhóm "Đã ghim" đầu lịch sử. */
  pinned?: boolean;
  /** Lưu trữ: ẩn khỏi nhóm ngày và tab, xem lại ở nhóm "Đã lưu trữ". */
  archived?: boolean;
  /** Goes to Archived once all its PRs are merged or closed (T-351.4); missing = off. `done`: links of PRs that no longer count (`autoArchive.ts`). */
  autoArchive?: { done: string[] };
  /** Đánh dấu chưa đọc (tay); tự xoá khi mở thread. */
  unread?: boolean;
  /** AI that answers the next turn (T-103.5); missing = `OLD_CHAT_AI`. */
  cli?: CliId;
  /** Model and effort of this chat's AI (T-132); `auto` = the AI's default; missing = see `chatPick.ts::threadPick`. */
  model?: string;
  effort?: Effort;
  /** AIs that review this chat's turns, each with its model (T-133); missing = none (`reviewers.ts`). */
  reviewers?: ReviewerPick[];
  /** Set once the chat has had a line; never cleared, so a chat rewound to empty is not a "new chat" (T-156). */
  started?: boolean;
  /** The interrupted turn (T-359, its time) this chat was marked unread for: once each. */
  cutAt?: string;
};

/** An edit the core already wrote (it sends every `diff` after writing, T-034). */
export type Diff = { path: string; before: string; after: string };
/** `risk`: tier + reasons from the Risk Engine (docs/security/permissions.md). */
/** `session_id`: session đang chờ duyệt — card chỉ hiện ở thread của session đó, không mất khi đổi tab. */
export type Perm = { session_id: string; request_id: string; name: string; input: unknown; reason: string; risk?: PermissionRisk; preview?: FilePreview; edit_path?: string };


export type NavId =
  | "home"
  | "projects"
  | "initiatives"
  | "tasks"
  | "agents"
  | "knowledge"
  | "decisions"
  | "tests"
  | "deploy"
  | "services"
  | "network"
  | "settings";

export type CenterTab = "chat" | "plan" | "tasks" | "files" | "tests" | "decisions" | "logs";

export const LIVE_NAVS: NavId[] = ["projects", "settings", "network"];
export const LIVE_TABS: CenterTab[] = ["chat", "plan", "files", "logs"];
