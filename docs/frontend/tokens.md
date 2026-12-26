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

Nguồn: `theme/tokens.css`, `theme/appearance.ts`. Giữ graphite + copper; không đổi palette khi chỉ sửa layout.

## Mặc định dark (espresso / graphite)

| Token | Vai trò |
| --- | --- |
| `--workspace` `#191a1c` | Nền chat |
| `--surface-1..3` | Sidebar, card, hover |
| `--accent` `#e5a05b` | CTA, mode pill, send |
| `--on-accent` `#171819` | Chữ trên accent |
| `--accent-soft` `#f0d4b0` | Auto, điểm nhấn nhẹ |
| `--text-primary/secondary/muted` | Hệ chữ; `--text-primary` còn là nền của `.btn-strong` (nút chính của một hàng trong danh sách) |

Accent chỉ cho hành động chính (mode, send, focus). Không sơn cam cả UI.

## Nghĩa màu (T-221)

Mỗi màu một nghĩa. Accent do user chọn (6 màu ở Settings → Appearance, gán inline bởi `applyAppearance`), nên không màu nào khác được dựa vào accent.

| Token | Nghĩa | Dùng ở |
| --- | --- | --- |
| `--accent` | Hành động chính | Nút Gửi, `.btn-solid`, Allow, mode pill, công tắc, viền focus |
| `--accent-text` | Chữ / icon vẽ bằng màu accent | Dấu ✓ menu, tiêu đề nhóm Settings… (thẻ câu hỏi trung tính, không dùng accent trừ nút Gửi) Tối = chính accent; sáng = accent trộn dần với đen tới 4.5:1 trên nền sáng tối nhất (`accentTextFor`). Ở sáng `--accent-soft` (chỉ dùng làm màu chữ) cũng lấy giá trị này |
| `--attention` + `--on-attention` | Đang chờ bạn (duyệt, câu hỏi, plan) | Nền và dấu trong hình của `WaitMark` ([status.md](status.md) → Dấu "chờ bạn"), viền khung câu hỏi của việc chạy nền. Vàng của app điện thoại; sáng cùng tông, đậm hơn để đạt 3:1. Gần `--warning` và accent Copper nên **hình và chữ** gánh phần phân biệt: không dùng làm màu chữ. Cố định, không theo accent (T-329) |
| `--warning` | Cẩn thận / sắp đầy | Mức rủi ro caution, nhãn diff M, context sắp đầy; chấm CI đang chạy của PR (theo màu GitHub, T-351.1) |
| `--error` + `--on-error` | Lỗi, rủi ro, phá huỷ | Allow ở lệnh mức danger (nền đỏ, chữ `--on-error`), Xoá chat, Bỏ worktree, Rewind (`ConfirmDialog danger`). Deny là nút phụ, không đỏ; nút phụ phá huỷ (Discard worktree) là `perm-ghost danger`: chữ và viền đỏ |
| `--success` / `--info` | Xong / đang chạy, thông tin | Mức safe, sao đang chạy |

Giao diện sáng có bản riêng của `--success` `--warning` `--error` `--info` `--attention` (đậm hơn). Mọi chữ màu ở sáng đạt ≥ 4.5:1 trên mọi nền chữ (nền app, workspace, sidebar, surface 1–3, ô nhập) của 5 palette — `theme/contrast.test.ts` kiểm; ảnh 6 accent × sáng/tối: e2e `colors.spec.ts`.

## Appearance

`silence.appearance.v2`: theme, palette, accent, density, wallpaper, blur, reduceMotion. Chỉnh ở Settings → **Appearance** (`settings/AppearanceSection.tsx`), áp dụng ngay; "Reset to default" cuối mục (nút duy nhất để reset giao diện; bấm hai lần trong 4 giây mới đặt lại) chỉ đặt lại giao diện, giữ ngôn ngữ, model và quyền. Nút phụ `.btn-light` theo theme (nền `--surface-2`, viền `--border-strong`), nút chính `.btn-solid` màu accent. Settings dùng scrollbar mảnh theo token `--scroll-thumb-idle`.

**Code & terminal** (cuối mục Giao diện, lưu ở `silence.prefs.v1`): font code (mặc định `Cascadia Code, Consolas, monospace`), cỡ chữ 12–15. Khung xem file/diff (`CodeViewer.tsx`) và xterm đọc từ `prefs`; xterm lấy `--workspace` / `--text-primary` / `--accent` / `--surface-hover` nên theme Sáng có terminal sáng. Đổi tuỳ chọn cập nhật `term.options`, không tạo lại terminal. Công tắc dùng `.switch` (nền `--accent`, núm trắng), chấm màu có dấu ✓ khi chọn.

## Scrollbar (Cursor-like)

Token: `--scroll-size` 6px; `--scroll-thumb-idle` (mờ) / `--scroll-thumb` / `--scroll-thumb-hover`. Thumb `border-radius: 999px`. Electron Windows: tắt `OverlayScrollbar` trong `main` để bo tròn có hiệu lực. Áp dụng `.chat-pane`, `.history-list`, panel dưới.

## Icon

`lucide-react`. Titlebar window buttons: stroke đậm, hover scale + glow copper.

## Tooltip

Không dùng tooltip native của OS. `TooltipLayer` (mount một lần trong `App.tsx`) tự chuyển mọi `title` thành `data-tip` và vẽ `.app-tip`: nền `--surface-3`, viền `--border-subtle`, chữ `--font-size-xs`, căn giữa dưới phần tử (không đủ chỗ thì lật lên trên), cách mép cửa sổ 8px. Hiện sau 450ms; đang có tip thì tip kế bên hiện ngay. Hiện cả khi Tab tới (`:focus-visible`); Esc, bấm chuột, cuộn, rời cửa sổ thì ẩn. Giảm chuyển động thì tắt fade.

Viết nhãn như cũ bằng `title={t(...)}`. Đuôi `(Ctrl+J)` trong chuỗi i18n hiện thành phím tắt mờ bên phải; đuôi `(chưa gắn)` / `(not wired yet)` (`common.notWired`) hiện thành ghi chú mờ (`parseTip` trong `tooltip.ts`). Nút chỉ có icon được gắn `aria-label` từ nhãn, nút có chữ được gắn `aria-description`.

**Xoá tip: `title={cond ? text : undefined}` hay `""` đều được** (T-231, T-247): `TooltipLayer` lấy `title` khỏi phần tử ngay khi thấy, nên khi React sau đó gỡ `title` thì DOM không đổi và `MutationObserver` không báo; chấm ở lịch sử từng ghi "Running" khi lượt đã xong. Vì vậy lớp này bọc `removeAttribute` của từng phần tử nó đã lấy `title`: React gỡ `title` (hay đặt `title=""`) là xoá cả `data-tip` (tip đang hiện cũng tắt) lẫn `aria-label`/`aria-description` do lớp này gắn. `data-tip` mà component tự đặt thì không bị đụng.

## Link và syntax

| Token | Vai trò |
| --- | --- |
| `--link` / `--link-hover` | Link http(s) và đường dẫn file trong câu trả lời |
| `--diff-add` `--diff-del` `--diff-*-bg` `--diff-*-chg` | Màu diff (vạch, nền dòng, phần chữ đổi) kiểu GitHub/Claude, dùng cho bảng diff trong chat và khung xem diff; tách khỏi `--success`/`--error` của UI |
| `--pr-merged` | Huy hiệu PR đã merge ở lịch sử chat (tím kiểu GitHub, T-101); các trạng thái khác dùng `--success` / `--error` / `--text-muted` |
| `--syn-keyword` `--syn-string` `--syn-comment` `--syn-number` `--syn-type` `--syn-tag` `--syn-attr` `--syn-regexp` `--syn-punct` | Màu syntax (`.tk-*`) của mọi chỗ hiện code: code block, diff, khung xem file, thẻ duyệt (scope nào ra class nào: `shiki.ts → RULES`) |

Cả hai nhóm có bản dark (`:root`) và light (`[data-theme="light"]`) trong `theme/tokens.css`. Number và tag dùng tông copper cho hợp palette.
