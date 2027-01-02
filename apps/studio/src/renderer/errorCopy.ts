import { aiName, BUILT_IN_AIS } from "./ais";
import type { T } from "./i18n";
import type { ErrorInfo } from "./types";

export type ErrorCopy = {
  title: string;
  body: string;
  hint: string;
  /** Retry có ích: chờ hoặc sửa xong là chạy tiếp được. Lỗi chưa phân loại: chỉ khi lõi báo `retryable`. */
  canRetry: boolean;
};

const REASON_MAX = 220;

/** Lý do ngắn, đọc được, cho thẻ lỗi chung: dòng có chữ đầu tiên, cắt gọn. */
export function errorReason(info: ErrorInfo | undefined, message: string): string {
  const raw = (info?.detail || message || "").replace(/^\s*(error|lỗi)\s*:\s*/i, "");
  const line = raw.split(/\r?\n/).map((s) => s.trim()).find(Boolean) ?? "";
  return line.length > REASON_MAX ? `${line.slice(0, REASON_MAX - 1).trimEnd()}…` : line;
}

/** `api_error`: what Claude said, without the core's and Claude Code's prefix; "" when that is only JSON (T-307). */
function apiReason(info: ErrorInfo, message: string): string {
  const said = (info.detail || message).replace(/^\S+ returned an error(:\s*|$)/, "").replace(/^API Error:\s*(\d{3}\b\s*)?/, "");
  const reason = errorReason(undefined, said);
  return /^[{[]/.test(reason) ? "" : reason;
}

/** "You've hit your 5-hour limit · resets 12pm (Asia/Bangkok)" → "12pm (Asia/Bangkok)". */
export function resetTime(detail: string): string {
  const m = detail.match(/resets?\s+(?:at\s+|on\s+)?([^·\n]+)/i);
  return m ? m[1].trim().replace(/[.\s]+$/, "") : "";
}

/** Out of quota (T-103.7): retrying cannot help until the reset. */
function quotaCopy(info: ErrorInfo, t: T, message: string): ErrorCopy {
  const cli = info.cli ? aiName(info.cli) : t("err.thisAi");
  const reset = resetTime(info.detail || message);
  return {
    title: t("err.QUOTA.title", { cli }),
    body: reset ? t("err.QUOTA.bodyReset", { cli, reset }) : t("err.QUOTA.body", { cli }),
    hint: t("err.QUOTA.hint"),
    canRetry: false,
  };
}

/** An AI whose accounts Settings keeps: signing in begins there (T-437.2). Another one has only its own way. */
const hasAccounts = (cli: string | undefined) => BUILT_IN_AIS.some((id) => id === cli);

/** Claude took a key instead of the login: another sign-in would not change that. */
const SOURCE = /credential source "([^"]*)"/;

/**
 * `auth_required`: signed out, or two cases that need other words. The adapters
 * say which one only in their message: Claude's "credential source" (`claude/index.ts::onInit`) and agy's
 * account picked in Settings (`agy/account.ts::agyLoginHint`).
 */
function authCopy(info: ErrorInfo, t: T): ErrorCopy {
  const cli = info.cli ? aiName(info.cli) : t("err.thisAi");
  // Retry although the core says `retryable: false`: the user signs in, then goes on from here (T-253).
  const source = info.detail.match(SOURCE);
  if (source) {
    return {
      title: t("err.AUTH_SOURCE.title", { cli }),
      body: source[1] ? t("err.AUTH_SOURCE.body", { cli, source: source[1] }) : t("err.AUTH_SOURCE.bodyUnknown", { cli }),
      hint: t("err.AUTH_SOURCE.hint"),
      canRetry: true,
    };
  }
  const title = t("err.AUTH.title", { cli });
  if (OF_SETTINGS.test(info.detail)) return { title, body: t("err.AUTH_ACCOUNT.body", { cli }), hint: t("err.AUTH_ACCOUNT.hint"), canRetry: true };
  return { title, body: t("err.AUTH.body", { cli }), hint: t(hasAccounts(info.cli) ? "err.AUTH.hint" : "err.AUTH.hint.other"), canRetry: true };
}

const OF_SETTINGS = /Settings → Accounts/;

/** AIs that the core can open in a terminal for that, and ask afterwards: what `accounts.verify` takes. */
const VERIFY_IN_TERMINAL: readonly string[] = ["agy"];

/** An error about the account that the AI uses in a terminal, which the user can put right there (T-417). */
export function ofTerminal(info: ErrorInfo): boolean {
  if (!info.cli || !VERIFY_IN_TERMINAL.includes(info.cli)) return false;
  return info.code === "verify_required" && !info.account?.saved;
}

/** Signing in puts it right, which Settings does: to an account added there once more (T-421), or to any (T-437.2). */
export function ofSettings(info: ErrorInfo): boolean {
  if (info.code === "auth_required") return hasAccounts(info.cli) && !SOURCE.test(info.detail);
  return info.code === "verify_required" && info.account?.saved === true && VERIFY_IN_TERMINAL.includes(info.cli ?? "");
}

/** `verify_required` (T-417). */
function verifyCopy(info: ErrorInfo, t: T): ErrorCopy {
  const cli = info.cli ? aiName(info.cli) : t("err.thisAi");
  const account = info.account?.email ?? t("err.VERIFY.account");
  return { title: t("err.VERIFY.title", { cli }), body: t("err.VERIFY.body", { cli, account }), hint: t(info.account?.saved ? "err.VERIFY.hint.saved" : "err.VERIFY.hint", { account }), canRetry: true };
}

export function errorCopy(info: ErrorInfo | undefined, t: T, message = ""): ErrorCopy {
  const cli = info?.cli ? aiName(info.cli) : t("err.thisAi");
  switch (info?.code) {
    case "quota_exhausted":
      return quotaCopy(info, t, message);
    case "auth_required":
      return authCopy(info, t);
    case "verify_required":
      return verifyCopy(info, t);
    case "rate_limited":
    case "overloaded": {
      // The core turns `retryable` off only when this turn already ran out of quota: a minute will not help.
      if (!info.retryable) return quotaCopy(info, t, message);
      const key = info.code === "rate_limited" ? "RATE" : "OVERLOADED";
      return { title: t(`err.${key}.title`, { cli }), body: t(`err.${key}.body`, { cli }), hint: t("err.wait"), canRetry: true };
    }
    case "network":
      return { title: t("err.NETWORK.title", { cli }), body: t("err.NETWORK.body", { cli }), hint: t("err.NETWORK.hint"), canRetry: true };
    case "api_error":
      if (!info.retryable) return quotaCopy(info, t, message);
      return { title: t("err.API.title", { cli }), body: apiReason(info, message) || t("err.API.body", { cli }), hint: t("err.GENERIC.hint"), canRetry: true };
    case "backend_not_found":
      return { title: t("err.NOT_FOUND.title", { cli }), body: t("err.NOT_FOUND.body", { cli }), hint: t("err.NOT_FOUND.hint", { cli }), canRetry: true };
  }
  // Mọi mã khác: nói thẳng lý do thay vì "Đã có lỗi". Không đẩy người dùng thử lại mù quáng.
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
