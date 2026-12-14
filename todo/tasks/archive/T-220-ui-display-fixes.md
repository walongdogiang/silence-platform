---
id: T-220
title: Sửa lỗi hiển thị chat — chat bị ép khi mở pane, tóm tắt lượt sai, bảng Context Usage không đóng
type: fix
status: done
phase: verify
area: [studio]
size: M
model: opus
model-build: sonnet
depends: []
branch: fix/T-220-ui-display-fixes
pr: 337
created: 2026-12-14
updated: 2026-12-15
---

## Ý bạn

- 👤 **Yêu cầu:** đánh giá lại giao diện chat, thẻ, nút, bố cục theo UX, dễ nhìn, quen thuộc như VS Code / Cursor / Claude desktop; rà bằng /phan-bien tối đa 2 vòng.
- 🤖 **Đề xuất:** 5 việc; việc 1 sửa 3 lỗi hiển thị gặp hằng ngày (bản đánh giá đã qua 2 vòng phản biện độc lập).
- 👤 **Chọn:** "Đưa cả 5 việc vào danh sách việc, làm việc 1 trước"; SEO không cần quan tâm.
- Nguồn: chat «Đánh giá giao diện chat, thẻ, bố cục» (phiên 08e371eb) · 2026-12-14

## Mục tiêu

Ba lỗi hiển thị thấy trên app thật (ảnh chụp Playwright 1366×728, AI giả) được sửa: khung chat không bị ép mất nút khi mở cột pane; dòng tóm tắt lượt không gọi lệnh là "file"; bảng Context Usage đóng được như mọi menu.

## Phạm vi

**Làm:** ba lỗi dưới đây + spec + test.
**Không làm:** đổi màu (T-221), đổi chữ/nhãn (T-222), nút thẻ (T-223), Ctrl+K (T-224), đổi bố cục lớn, đổi mặc định Explorer (đã cân nhắc và bỏ: máy đã dùng có sẵn cờ localStorage, và Explorer là nơi xem nhãn M/A).

## Đọc trước

- Grid: `apps/studio/src/renderer/styles.css:118-133` (`.shell` columns, `--context-w` 310px, 240px dưới 1280px ở `:3137`); pane: `renderer/paneLayout.ts` (`PANE_MIN` 360, `PANE_MAX_SHARE` 0.7); `App.tsx` `historyHidden` (~339, ~2697, class `no-history` ~2797).
- Nút model: `styles.css:2167-2168` (`.composer-bar > .mode-dd:has(.model-trigger) { min-width: 0; flex: 0 1 auto }` → co về 0). Spec `composer.md` (Trigger T-139: cắt "…" khi hẹp, một dòng).
- Tóm tắt lượt: `components/ChatPane.tsx` → `exploreLabel` (~255-277; nhánh `else files += 1` đếm mọi tool là file), `chatMeta.ts` → `countExplored`. Spec `chat.md` (cấu trúc lượt; "Explored không hiện rỗng").
- Context Usage: `components/Composer.tsx` effect ~247 (`if (!modeOpen && !modelOpen && !filesOpen) return;` → khi chỉ bảng usage mở thì Esc / bấm ngoài không đóng), `showUsage` ~196, bảng ~385 ("View Report" là `<span>` không bấm được ~389). Composer không có prop chat id nên bảng còn mở khi đổi chat.

## Tái hiện

1. Cửa sổ 1366 rộng, Explorer + thanh Agents đang hiện, Ctrl+J mở Terminal → chat còn ~290px, nút "Claude · Opus · Medium" biến mất. Mong đợi: chat đủ rộng, nút model còn (cắt "…" nếu hẹp).
2. Gửi `ask` (AI giả) → Allow → mở "Worked for" → ghi "Explored 1 file" dù lượt chỉ chạy `npm install`. Mong đợi: "Ran 1 command".
3. Bấm vòng context → bảng Context Usage mở → Esc / bấm ra ngoài / Ctrl+N sang chat mới: bảng vẫn mở. Mong đợi: đóng.

## Thiết kế

- **Chat bị ép (đã chốt, chờ duyệt ở cổng):** khi cột pane mở mà bề rộng còn cho chat < 420px (cửa sổ − Explorer − Agents − pane), thanh Agents **tự thu** (thêm class `no-history`), không ghi đè lựa chọn đã lưu `silence.shell.history`. Nút hiện thanh Agents ở cuối hàng tab vẫn còn; bấm vào khi đang tự thu thì hiện lại và giữ hiện tới khi đóng pane (cờ tạm, không lưu). Hàm thuần `historySqueezed(...)` ở `paneLayout.ts`. Ví dụ: 1366 − 240 − 310 − 520 = 296 < 420 → thu Agents → chat ~606px.
- **Bề rộng pane hiện ra (thêm lúc build):** chỉ thu Agents chưa đủ ở 1100 (chat ~340px, vòng context bị đẩy mất) → bề rộng hiện ra của pane hẹp lại để chat giữ 420px, không dưới 360 (`fitPaneWidth`); giá trị nhớ không đổi, muốn rộng hơn thì phóng to.
- Nút model: `min-width: 5rem` cho `.mode-dd` của model (7.5rem làm tràn hàng ở chat trống có chip worktree), vòng gauge `flex: none`; cắt "…" đúng spec T-139; **không** xuống dòng (tốn chỗ dọc).
- **Tóm tắt lượt:** đếm theo loại tool, cùng thứ tự `narrateToolLive`: đọc/liệt kê → file, tìm → search, sửa/ghi → "Edited N files", lệnh shell + `proc_start` → "Ran N commands"; ghép bằng ` · `. Chỉ có bước không thuộc loại nào (MCP, trình duyệt) → "N steps" (để vẫn mở xem được bước; bỏ "Explored —" mà không có dòng này thì lượt đã xong mất danh sách bước). Hàm thuần ở `chatMeta.ts`.
- **Context Usage:** effect đóng gắn cả khi `showUsage`; bấm ngoài bảng, ngoài vòng gauge và ngoài menu Files thì đóng; prop `chatId` cho Composer, đổi chat thì đóng; "View Report" bỏ (không có báo cáo nào để mở).
- **Đã thử, bỏ:** `flex-wrap` hàng cài đặt (trái T-139, tốn chỗ dọc); Explorer mặc định ẩn (không tác dụng với máy cũ, giấu nhãn git); chỉ giới hạn bề rộng pane mà không thu Agents (ở 1366: 1366−240−310−480 = 336 < `PANE_MIN` 360, không đủ).

## Kế hoạch

1. [x] Test đỏ: `chatMeta.test.ts` — đếm tool `Bash` ra command, không ra file; `paneLayout.test.ts` — `historySqueezed` đúng ở 1366/1100; `Composer.test.tsx` — Esc, bấm ngoài, đổi `chatId` đóng bảng usage. Chạy thấy đỏ.
2. [x] `chatMeta.ts`: hàm đếm tool theo loại + nhãn; `ChatPane.tsx` → `exploreLabel` dùng nó, bỏ stub "—"; chuỗi mới ở `i18n.ts` (EN + VI: `meta.ran1` / `meta.ran`…).
3. [x] `paneLayout.ts` → `historySqueezed`; `App.tsx`: tính bề rộng cửa sổ (resize listener), class `no-history` khi bị thu, cờ tạm "user bấm hiện" xoá khi đóng pane.
4. [x] `styles.css`: `min-width` cho nút model trong `.composer-bar`.
5. [x] `Composer.tsx`: effect đóng gồm `showUsage`, bấm ngoài, prop `chatId`; bỏ "View Report"; App truyền `chatId`.
6. [x] E2E mới `apps/studio/e2e/layout-squeeze.spec.ts`: cửa sổ 1366×728, Ctrl+J → thanh Agents ẩn, nút "AI, model and effort" hiện; đóng pane → Agents hiện lại. Gộp kiểm "Ran 1 command" sau `ask` vào spec này.
7. [x] Spec: `layout.md` (Grid + luật tự thu), `chat.md` (nhãn Explored/Ran), `composer.md` (bảng usage đóng ra sao, bỏ View Report); `pnpm check:docs`.

## Tiêu chí xong

- [x] Test tái hiện lỗi: đỏ trước, xanh sau — kiểm: `pnpm --filter @silence/studio exec vitest run src/renderer/chatMeta.test.ts src/renderer/paneLayout.test.ts` → trước sửa 5 failed, sau sửa 16 passed. Phần bảng Context Usage kiểm bằng e2e (Studio không có môi trường DOM cho vitest; `Composer.test.tsx` chỉ render tĩnh)
- [x] Mở pane ở 1366 thì Agents tự thu, nút model còn; đóng pane thì Agents về như cũ; Context Usage đóng bằng Esc / bấm ngoài / đổi chat — kiểm: `pnpm --filter @silence/studio exec playwright test --project=fake e2e/layout-squeeze.spec.ts` → 3 passed; ảnh 1366 và 1100 xem bằng mắt: chat ~600px / 420px, vòng gauge còn
- [x] Lượt chỉ chạy lệnh ghi "Ran 1 command", không có "Explored —" — kiểm: cùng e2e trên + vitest `chatMeta.test.ts` → xanh
- [x] Typecheck + vitest Studio xanh — kiểm: `pnpm --filter @silence/studio exec tsc --noEmit -p .` → 0 lỗi; `pnpm --filter @silence/studio test` → 621 passed; e2e liên quan (approval, attention, menus, smoke, terminal, explorer-worktree, question) → 11 passed
- [x] Spec cập nhật (`layout.md`, `chat.md`, `composer.md`, `codemap.md`) — kiểm: `pnpm check:docs` → OK
- [x] E2E đầy đủ trên CI xanh — kiểm: `ci-ok` của PR #337 → SUCCESS (studio, studio-e2e, docs-check xanh)
- [ ] (user) Trên Studio thật: mở Terminal khi đang chat, thấy chat không bị ép; bấm vòng context rồi Esc thấy bảng đóng.

## Nhật ký

### 2026-12-14 · design/plan · Opus
- Quyết định: thu thanh Agents tạm thời khi mở pane thay vì đổi mặc định Explorer hay flex-wrap (lý do ở Thiết kế); số liệu từ ảnh `D:/vuhieu/5ilence-worktrees/ui-review-shots/` (14, 23, 19/20).
- Bước kế: chờ cổng duyệt, rồi bước 1.

### 2026-12-15 · build/verify · Opus
- Quyết định: thêm `fitPaneWidth` (ngoài kế hoạch, trong phạm vi "chat không bị ép") vì ảnh 1100 cho thấy chat vẫn ~340px và vòng gauge bị đẩy mất; đếm thêm "Edited" và "N steps" để lượt chỉ sửa file / chỉ MCP không mất danh sách bước.
- Đã thử, bỏ: `min-width: 7.5rem` cho nút model → tràn hàng ở chat trống (chip worktree) → 5rem.
- Bước kế: mở PR, chờ `ci-ok`, đóng việc trong PR, merge.

### 2026-12-15 · verify · Opus
- CI PR #337 xanh lần đầu; đóng việc trong PR. Còn (user): thử trên Studio thật.
