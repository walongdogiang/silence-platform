---
description: Token màu và appearance của Studio — palette dark mặc định, mục Giao diện trong Settings, scrollbar, icon, màu link và syntax.
type: spec
code:
  - apps/studio/src/renderer/theme/tokens.css
  - apps/studio/src/renderer/theme/appearance.ts
  - apps/studio/src/renderer/components/settings/AppearanceSection.tsx
  - apps/studio/src/renderer/components/TooltipLayer.tsx
  - apps/studio/src/renderer/tooltip.ts
---
# Tokens & appearance

Nguồn: `theme/tokens.css`, `theme/appearance.ts`. Xám trung tính, không ngả xanh (T-372.2); không đổi palette khi chỉ sửa layout.

## Mặc định dark (espresso / graphite)

| Token | Vai trò |
| --- | --- |
| `--workspace` `#191919` | Nền chat |
| `--surface-1..3` | Cột hai bên, menu nổi, thẻ |
| `--surface-hover` / `--surface-active` | Dòng dưới con trỏ / dòng đang chọn, nút đang bật. Mọi màu chữ, kể cả đỏ, đạt 4.5:1 trên `--surface-active`. Menu nổi đặt `--surface-hover` = `--surface-active` vì nền của nó gần màu rê chuột |
| `--btn` `--btn-hover` `--on-btn` | Nút chính: `#efefef` chữ `#191919` như Claude nền tối (nền sáng: gần đen chữ trắng) |
| `--btn-2` `--btn-2-hover` | Nút phụ: nền xám `#3b3b3b`. Mọi nút phẳng: không viền, không quầng sáng, chữ nét thường, cao 28px (user chọn 2026-12-28, thay quầng sáng của T-372.2) |
| `--row-h` 34px (compact 30, spacious 38) | Chiều cao một dòng: chat, menu trái, cột chi tiết, menu nổi |
| `--accent` `#e5a05b` | Công tắc, viền focus, dấu ✓, tab đang mở |
| `--on-accent` `#171819` | Chữ trên accent |
| `--accent-soft` `#f0d4b0` | Auto, điểm nhấn nhẹ |
| `--text-primary/secondary/muted` | Hệ chữ |

**Nút và viền thẻ chỉ xám và trắng** (T-372.2), không dùng màu nhấn. Đỏ chỉ ở nút của việc nguy hiểm: Allow của lệnh nguy hiểm, nút xác nhận xoá, nhãn Bypass; nút phụ phá huỷ thì chữ đỏ, nền xám.

**Ngoại lệ duy nhất: nút Open workspace ở màn hình trống** (`.sky-btn`, `ChatPane.tsx`; user chọn 2026-12-28). Cả bức trời ép vào nút 224×56, chữ trắng chân ngả xanh nhạt, viền mờ xanh đậm quanh nét chữ giữ độ đọc được trên mây. Giống nhau ở nền tối và sáng. Ảnh và phông ở `assets/sky-button/`; phông Nunito (OFL) chỉ có A–Z, a–z và dấu cách: đổi chữ sang ký tự khác thì phải làm lại file phông. Các nút Open workspace khác vẫn là nút thường.

## Nghĩa màu (T-221)

Mỗi màu một nghĩa. Accent do user chọn (cam, xanh da trời, hồng ở Settings → Appearance; lựa chọn cũ khác ba màu này thì về cam; gán inline bởi `applyAppearance`), nên không màu nào khác được dựa vào accent.

| Token | Nghĩa | Dùng ở |
| --- | --- | --- |
| `--accent` | Đang bật, đang chọn, đang focus | Công tắc, viền focus, tab đang mở |
| `--accent-text` | Chữ / icon vẽ bằng màu accent | Dấu ✓ menu, tiêu đề nhóm Settings… (thẻ câu hỏi trung tính, không dùng accent) Tối = chính accent; sáng = accent trộn dần với đen tới 4.5:1 trên nền sáng tối nhất (`accentTextFor`). Ở sáng `--accent-soft` (chỉ dùng làm màu chữ) cũng lấy giá trị này |
| `--attention` + `--on-attention` | Đang chờ bạn (duyệt, câu hỏi, plan) | Nền và dấu trong hình của `WaitMark` ([status.md](status.md) → Dấu "chờ bạn"), chấm ở danh sách chat. Cùng tông vàng của app điện thoại; sáng đậm hơn để đạt 3:1. Gần `--warning` và accent Copper nên **hình và chữ** gánh phần phân biệt: không dùng làm màu chữ. Cố định, không theo accent (T-329) |
| `--warning` | Cẩn thận / sắp đầy | Mức rủi ro caution, nhãn diff M, context sắp đầy; chấm CI đang chạy của PR (theo màu GitHub, T-351.1) |
| `--error` + `--on-error` | Lỗi, rủi ro, phá huỷ | Allow ở lệnh mức danger (nền đỏ, chữ `--on-error`), Xoá chat, Bỏ worktree, Rewind (`ConfirmDialog danger`). Deny là nút phụ, không đỏ; nút phụ phá huỷ (Discard worktree) là `perm-ghost danger`: chữ đỏ, nền xám |
| `--success` / `--info` | Xong / đang chạy, thông tin | Mức safe, sao đang chạy trong hội thoại |
| `--state-done` / `--state-run` | Chấm ở danh sách chat | [status.md](status.md) → Chấm của danh sách chat |

Giao diện sáng có bản riêng của `--success` `--warning` `--error` `--info` `--attention` (đậm hơn). Mọi chữ màu ở sáng đạt ≥ 4.5:1 trên mọi nền chữ (nền app, workspace, sidebar, surface 1–3, ô nhập) của 5 palette. Chữ chính, phụ, mờ đạt 4.5:1 ở cả hai nền, kể cả dòng rê chuột và dòng đang chọn; chấm và icon PR đạt 3:1 — `theme/contrast.test.ts` kiểm. Màn hình thật (chữ, nút ≥ 24×24, nút xám): e2e `look.spec.ts`; ảnh 3 accent × sáng/tối: `colors.spec.ts`.

## Appearance

`silence.appearance.v2`: theme, palette, accent, density, wallpaper, blur, reduceMotion. Chỉnh ở Settings → **Appearance** (`settings/AppearanceSection.tsx`), áp dụng ngay; "Reset to default" cuối mục (nút duy nhất để reset giao diện; bấm hai lần trong 4 giây mới đặt lại) chỉ đặt lại giao diện, giữ ngôn ngữ, model và quyền. Nút phụ `.btn-light` nền `--btn-2`, nút chính `.btn-solid` nền `--btn`. Settings dùng scrollbar mảnh theo token `--scroll-thumb-idle`.

**Code & terminal** (cuối mục Giao diện, lưu ở `silence.prefs.v1`): font code (mặc định `Cascadia Code, Consolas, monospace`), cỡ chữ 12–15. Khung xem file/diff (`CodeViewer.tsx`) và xterm đọc từ `prefs`; xterm lấy `--workspace` / `--text-primary` / `--accent` / `--surface-active` nên theme Sáng có terminal sáng. Đổi tuỳ chọn cập nhật `term.options`, không tạo lại terminal. Công tắc dùng `.switch` (nền `--accent`, núm trắng), chấm màu có dấu ✓ khi chọn.

## Scrollbar (Cursor-like)

Token: `--scroll-size` 6px; `--scroll-thumb-idle` (mờ) / `--scroll-thumb` / `--scroll-thumb-hover`. Thumb `border-radius: 999px`. Electron Windows: tắt `OverlayScrollbar` trong `main` để bo tròn có hiệu lực. Áp dụng `.chat-pane`, `.history-list` (lúc nghỉ dùng `--scroll-thumb`, không dùng bản mờ), panel dưới.

## Cỡ chữ

Phông Segoe UI, không ép khoảng cách chữ (T-397). Chữ của cuộc trò chuyện (câu trả lời, tin của user, ô nhập) 15px, dòng 22px (`--font-size-chat`, `--line-height-chat`), ngang app Claude trên Windows; danh sách, menu, danh sách bước 14px.

## Icon

`lucide-react`, nét 1,5px ở mọi cỡ (T-397: luật `svg.lucide` đầu `styles.css`; để nét gốc thì icon 14px chỉ còn 1,2px, nhìn cứng). Cỡ mới ngoài 10–18 và 20 thì thêm một dòng ở đó; icon tự đặt `strokeWidth` khác 2 giữ nét riêng. Nút dưới tin nhắn và nút đính kèm 16px. Menu trái 20px; cột chi tiết, menu nổi và thanh trên 18px. Icon PR (`PrIcon.tsx`) nét 2.5, 15px ở danh sách, 18px ở cột chi tiết; số đi kèm màu xám. Nút cửa sổ (− □ ×) xám, rê chuột mới có nền. Nút bấm tối thiểu 24×24.

## Tooltip

Không dùng tooltip native của OS. `TooltipLayer` (mount một lần trong `App.tsx`) tự chuyển mọi `title` thành `data-tip` và vẽ `.app-tip`: nền `--surface-3`, viền `--border-ui`, bo 8px, chữ 13px, căn giữa phía trên phần tử (không đủ chỗ, như ở thanh trên, thì xuống dưới), cách mép cửa sổ 8px. Hiện sau 450ms; đang có tip thì tip kế bên hiện ngay. Hiện cả khi Tab tới (`:focus-visible`); Esc, bấm chuột, cuộn, rời cửa sổ thì ẩn. Giảm chuyển động thì tắt fade.

Viết nhãn như cũ bằng `title={t(...)}`. Có phím tắt thì `title={withKeys(t(...), "togglePanel")}` (`appMenu.ts`): phím lấy từ `SHORTCUTS`, hoặc `LOCAL_KEYS` cho phím riêng của một ô (Ctrl+F, Esc…), hiện mờ bên phải. Không gõ phím vào `i18n.ts` (`tooltip.test.ts` chặn); đuôi `(chưa gắn)` / `(not wired yet)` (`common.notWired`) hiện thành ghi chú mờ (`parseTip` trong `tooltip.ts`). Nút chỉ có icon bắt buộc có `title` (hoặc `data-tip` kèm `aria-label`), `iconButtons.test.ts` quét mã nguồn để chặn; nó được gắn `aria-label` từ nhãn (không kèm phím), nút có chữ được gắn `aria-description`.

**Xoá tip: `title={cond ? text : undefined}` hay `""` đều được** (T-231, T-247): `TooltipLayer` lấy `title` khỏi phần tử ngay khi thấy, nên khi React sau đó gỡ `title` thì DOM không đổi và `MutationObserver` không báo; chấm ở lịch sử từng ghi "Running" khi lượt đã xong. Vì vậy lớp này bọc `removeAttribute` của từng phần tử nó đã lấy `title`: React gỡ `title` (hay đặt `title=""`) là xoá cả `data-tip` (tip đang hiện cũng tắt) lẫn `aria-label`/`aria-description` do lớp này gắn. `data-tip` mà component tự đặt thì không bị đụng.

## Link và syntax

| Token | Vai trò |
| --- | --- |
| `--link` / `--link-hover` | Link http(s) và đường dẫn file trong câu trả lời |
| `--diff-add` `--diff-del` `--diff-*-bg` `--diff-*-chg` | Màu diff (vạch, nền dòng, phần chữ đổi) kiểu GitHub/Claude, dùng cho bảng diff trong chat và khung xem diff; tách khỏi `--success`/`--error` của UI |
| `--pr-merged` | Huy hiệu PR đã merge ở lịch sử chat (tím kiểu GitHub, T-101); các trạng thái khác dùng `--success` / `--error` / `--text-muted` |
| `--syn-keyword` `--syn-string` `--syn-comment` `--syn-number` `--syn-type` `--syn-tag` `--syn-attr` `--syn-regexp` `--syn-punct` | Màu syntax (`.tk-*`) của mọi chỗ hiện code: code block, diff, khung xem file, thẻ duyệt (scope nào ra class nào: `shiki.ts → RULES`) |

Cả hai nhóm có bản dark (`:root`) và light (`[data-theme="light"]`) trong `theme/tokens.css`. Number và tag dùng tông copper cho hợp palette.
