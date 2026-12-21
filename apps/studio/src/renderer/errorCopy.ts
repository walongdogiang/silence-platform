import type { T } from "./i18n";
import type { ErrorInfo } from "./types";

export type ErrorCopy = {
  title: string;
  body: string;
  hint: string;
  /** Chỉ true khi lõi báo lỗi tạm thời (`retryable`). Lỗi chưa phân loại không tự cho thử lại. */
  canRetry: boolean;
};

const REASON_MAX = 220;

/** Lý do ngắn, đọc được, cho thẻ lỗi chung: dòng có chữ đầu tiên, cắt gọn. */
export function errorReason(info: ErrorInfo | undefined, message: string): string {
  const raw = (info?.detail || message || "").replace(/^\s*(error|lỗi)\s*:\s*/i, "");
  const line = raw.split(/\r?\n/).map((s) => s.trim()).find(Boolean) ?? "";
  return line.length > REASON_MAX ? `${line.slice(0, REASON_MAX - 1).trimEnd()}…` : line;
}

/** "You've hit your 5-hour limit · resets 12pm (Asia/Bangkok)" → "12pm (Asia/Bangkok)". */
export function resetTime(detail: string): string {
  const m = detail.match(/resets?\s+(?:at\s+|on\s+)?([^·\n]+)/i);
  return m ? m[1].trim().replace(/[.\s]+$/, "") : "";
}

/** Product name of a CLI id for the cards ("claude" → "Claude"). */
export function cliLabel(cli: string): string {
  return cli === "claude" ? "Claude" : cli === "codex" ? "Codex" : cli;
}

export function errorCopy(info: ErrorInfo | undefined, t: T, message = ""): ErrorCopy {
  // TS core: an AI out of quota (T-103.7). Its name comes with the error; retrying cannot help.
  if (info?.code === "quota_exhausted") {
    const cli = info.cli ? cliLabel(info.cli) : t("err.QUOTA.thisAi");
    const reset = resetTime(info.detail || message);
    return {
      title: t("err.QUOTA.title", { cli }),
      body: reset ? t("err.QUOTA.bodyReset", { cli, reset }) : t("err.QUOTA.body", { cli }),
      hint: t("err.QUOTA.hint"),
      canRetry: false,
    };
  }
  // Mọi mã khác (`auth_required`, `rate_limited`…): nói thẳng lý do thay vì "Đã có lỗi". Không đẩy người dùng thử lại mù quáng.
  const reason = errorReason(info, message);
  return {
    title: t("err.GENERIC.title"),
    body: reason || t("err.GENERIC.body"),
    hint: t("err.GENERIC.hint"),
    // Không có `info` = lỗi phía Studio (main hoặc renderer), thường tạm thời → cho thử lại.
    // Lõi đã gửi `info`: chỉ thử lại khi lõi nói `retryable`.
    canRetry: info ? info.retryable === true : true,
  };
}

/** Dòng chi tiết kỹ thuật: mã rồi `detail`. */
export function errorDetail(info: ErrorInfo | undefined, message: string): string {
  if (!info) return message;
  return info.detail ? `${info.code}\n${info.detail}` : info.code;
}
