/**
 * Nội dung thông báo desktop khi agent chờ duyệt. Chỉ nhận **lý do** (tiêu đề tầng rủi ro), không bao giờ
 * nhận lệnh hay đường dẫn: thông báo hiện cả trên màn hình khoá và có thể bị chụp lại.
 */
export type Notice = { title: string; body: string };

const MAX_BODY = 90;

export function permissionNotice(reason: unknown): Notice {
  const text = typeof reason === "string" ? reason.replace(/\s+/g, " ").trim() : "";
  const body = text.length > MAX_BODY ? `${text.slice(0, MAX_BODY - 1)}…` : text;
  return { title: "5ilence needs your approval", body: body || "The agent is waiting for your decision." };
}

/** "Agent xong": chỉ tên chat, không bao giờ nội dung trả lời (cùng lý do như trên). */
export function doneNotice(title: unknown): Notice {
  const text = typeof title === "string" ? title.replace(/\s+/g, " ").trim() : "";
  const body = text.length > MAX_BODY ? `${text.slice(0, MAX_BODY - 1)}…` : text;
  return { title: "5ilence is done", body: body || "The agent finished its reply." };
}

/** Tuỳ chọn renderer gửi kèm (Settings → Thông báo). Thiếu hoặc sai kiểu = bật, như trước. */
export function noticeOpts(v: unknown): { notify: boolean; flash: boolean } {
  const o = v && typeof v === "object" ? (v as Record<string, unknown>) : {};
  return { notify: o.notify !== false, flash: o.flash !== false };
}

/** Chỉ báo khi người dùng không nhìn thấy cửa sổ (đang ở app khác, thu nhỏ hoặc ẩn). */
export function shouldNotify(win: { isFocused(): boolean; isMinimized(): boolean; isVisible(): boolean } | null): boolean {
  if (!win) return false;
  return !win.isVisible() || win.isMinimized() || !win.isFocused();
}
