---
id: T-116
title: Hộp duyệt cấu hình repo gọn, dạng thẻ trong app
type: feature
status: done
phase: verify
area: [studio]
size: M
model: opus
model-build: sonnet
depends: []
branch: feat/T-116-repo-trust-card
pr: 171
created: 2026-12-05
updated: 2026-12-05
---

## Ý bạn

- 👤 **Muốn:** hộp "Duyệt cấu hình repo trước khi mở chat" quá dài (hộp native, liệt kê đủ từng hook kèm lệnh), làm gọn như thẻ "Trust this workspace?" của Claude Code desktop.
- 👤 **Yêu cầu:** giữ đủ ba lựa chọn (cho phép / chạy không dùng cấu hình repo / huỷ) trừ khi user đồng ý khác; đổi chữ và mọi thứ làm "cho phép" dễ hơn phải được user duyệt.
- Nguồn: chat giao việc `local_2f6d30a1` · 2026-12-05
- 👤 **Yêu cầu:** "ngôn ngữ thông báo theo ngôn ngữ trong setting người dùng chọn nhé" · 2026-12-05

## Mục tiêu

Người dùng hiểu trong một lần nhìn: repo này sẽ tự chạy bao nhiêu lệnh ngoài Risk Engine, ở thư mục nào, và chọn được ngay; chi tiết từng lệnh vẫn xem được nhưng gập sẵn.

## Phạm vi

**Làm:** giao diện hộp duyệt ở Studio (main + preload + renderer), chuỗi VI/EN, spec + codemap.
**Không làm:** đổi lõi (`repo_config.review/approve`, hash, mã lỗi -32010), đổi cái gì được liệt kê, đổi luật duyệt.

## Đọc trước

- `apps/studio/src/main/repoReview.ts` → `reviewDialog` (chữ, nút, tối đa 20 dòng); `apps/studio/src/main/index.ts` → `callCoreReviewed` (hộp native, `defaultId` = Huỷ, approve → `repo_config.approve` rồi gọi lại; ignore → gọi lại với `repo_config: "ignore"`).
- `docs/adapters/claude-sdk.md` → **Duyệt cấu hình repo** (dòng Studio); `docs/codemap.md` dòng "Duyệt cấu hình repo".
- Hộp trong app sẵn có: `apps/studio/src/renderer/components/ConfirmDialog.tsx` (focus Huỷ, Esc/nền = Huỷ, Tab trong hộp). Main → renderer đã có kênh kiểu `silence-preview-state` (`preload/index.ts`).
- Rule: `.claude/rules/frontend-boundary.md` (chuỗi UI qua `i18n.ts`).

## Bối cảnh

Đã kiểm khi thiết kế (2026-12-05):
- **Claude Code desktop:** chỉ có ảnh chụp user gửi — thẻ tối "Trust this workspace?", một câu, đường dẫn trong chip, link "security guide", hai nút Cancel / Trust workspace (Trust là nút sáng). Chưa tra tài liệu Claude (quy ước: user gõ `/search-claude workspace trust hooks mcp dialog` nếu cần).
- **VS Code (Cursor dựa trên VS Code):** trang Workspace Trust (code.visualstudio.com/docs/editing/workspaces/workspace-trust) chỉ có ảnh "Trust this folder dialog" và nút "No, I don't trust the authors" → Restricted Mode (tắt agent AI, terminal, task, debug, cài đặt workspace, extension). Không thấy chữ đầy đủ của hộp. **Cursor chưa kiểm** (không có tài liệu đã đọc).
- Renderer vốn đã trả lời thẻ quyền đỏ/vàng của Risk Engine (`session.permission`), nên cho renderer trả lời hộp này không nới ranh giới tin cậy hiện có.

## Thiết kế

**Đã chốt (user, 2026-12-05):** phương án a, chữ và nút như bản phác; ngôn ngữ theo Settings.

Phương án đã cân nhắc:
- **a) Thẻ trong cửa sổ chính (khuyến nghị):** main gửi `{id, review, atCreate}` qua kênh mới, renderer hiện thẻ modal, trả lời đúng `id` đang chờ; cửa sổ chưa sẵn sàng hoặc tải lại → hộp native rút gọn (b) hoặc Huỷ.
- **b) Giữ hộp native, rút chữ:** một dòng tóm tắt theo loại, tối đa ~5 dòng tên, lệnh cắt ngắn. Ít code nhất, nhưng vẫn kiểu Windows, không gập được, chỉ tiếng Việt.
- **c) Cửa sổ con riêng của main:** HTML riêng, preload riêng, không có nội dung agent. Đẹp như (a), tin cậy như (b), nhưng nhiều code nhất (entry build mới) và hiện chậm hơn.

Ngôn ngữ (user yêu cầu 2026-12-05): mọi chữ của hộp và lỗi "đã huỷ" theo Settings → Chung → Ngôn ngữ (`Appearance.lang`, chỉ renderer biết; `docs/frontend/i18n.md`). Với (a) thẻ dùng `useT()`; main không còn chữ hiển thị: không có cửa sổ hoặc cửa sổ tải lại khi đang hỏi → Huỷ (bỏ hộp native dự phòng), lỗi huỷ trả mã để renderer dịch. (b)/(c) sẽ phải gửi `lang` từ renderer sang main.

Ràng buộc không được phá: focus mặc định ở Huỷ; Esc/bấm nền = Huỷ; Enter không tự cho phép; ba kết quả giữ nguyên ánh xạ sang RPC.

## Kế hoạch

1. [x] `repoReview.ts`: bỏ `reviewDialog` (chữ chuyển sang renderer); tách luồng hỏi/duyệt khỏi `callCoreReviewed` thành hàm nhận `ask()` để test; huỷ → lỗi mang mã `REVIEW_CANCELLED` — kiểm: `repoReview.test.ts`
2. [x] `main/index.ts`: `ask()` gửi `silence-repo-review` cho cửa sổ chính, chờ `silence-repo-review-answer` đúng `id`; không có cửa sổ, cửa sổ đóng hoặc tải lại → Huỷ — kiểm: test bước 1 + chạy Studio
3. [x] `preload/index.ts`: `onRepoReview`, `answerRepoReview` — kiểm: `tsc`
4. [x] Renderer: `RepoTrustCard.tsx` (theo khung `ConfirmDialog`), gắn ở App; chuỗi VI + EN trong `i18n.ts` (tóm tắt theo loại, số mục, nhãn nút, lỗi đã huỷ); CSS — kiểm: test component (vitest) ở cả `vi` và `en`
5. [x] Docs: `docs/adapters/claude-sdk.md` dòng Studio, `docs/codemap.md`, spec UI trong `docs/frontend/layout.md` — kiểm: `npm run check:docs`
6. [x] Chạy thử Studio trên `D:\vuhieu\5ilence-test` với `SILENCE_CORE_DATA` tạm, chụp thẻ, dọn chat thử

## Tiêu chí xong

- [x] Mở chat ở repo có hook chưa duyệt → thẻ trong app: tiêu đề, câu tóm tắt có số mục, chip đường dẫn, chi tiết gập, 3 nút; giữa phiên chỉ 2 nút — kiểm: vitest `RepoTrustCard` + ảnh chụp Studio → vitest `RepoTrustCard.test.tsx` xanh; Studio build thật trên `5ilence-test` (2 hook + 1 env) hiện thẻ VI/EN, "Xem 3 mục" mở đúng 3 dòng
- [x] Focus mặc định Huỷ, Esc và bấm nền = Huỷ — kiểm: vitest → vitest (`keyChoice`, Huỷ đứng trước); Studio thật: Esc đóng thẻ, không tạo phiên. Focus và bấm nền chỉ kiểm bằng mắt, không có test DOM
- [x] Ba lựa chọn gọi đúng RPC như trước (approve → `repo_config.approve` rồi gọi lại; ignore → `repo_config: "ignore"`; huỷ → lỗi `REVIEW_CANCELLED`) — kiểm: `repoReview.test.ts` → `repoReview.test.ts` xanh; Studio thật: ignore → audit `loaded:false, by:user`; Cho phép → `repo_config.approve` rồi `loaded:true, by:approved`
- [x] Chữ của thẻ và lỗi "đã huỷ" theo ngôn ngữ trong Settings (VI/EN), không còn chữ cứng ở main — kiểm: vitest render thẻ với `LangContext` `vi` và `en` → vitest `vi`/`en` xanh; Studio thật đổi Settings sang Tiếng Việt thì thẻ đổi theo
- [x] Không có cửa sổ / cửa sổ tải lại khi đang hỏi → không treo, tính là Huỷ — kiểm: `repoReview.test.ts` → test `ReviewBroker` "cancels at once without a window, and cancels all on reload" xanh
- [x] Typecheck + test Studio xanh — kiểm: `npx tsc --noEmit -p apps/studio`, `npm test --workspace @silence/studio` → tsc sạch; 59 file / 389 test pass
- [x] Docs + codemap cập nhật — kiểm: `npm run check:docs` → OK: 29 file docs hợp lệ
- [ ] (user) Mở chat ở `5ilence-test` thấy thẻ mới, chọn được cả ba

## Phát sinh

- `npm run studio` không có cách dùng thư mục dữ liệu Electron riêng (localStorage chung với Studio thật); lần này chạy bản build với `--user-data-dir`. Có thể thêm biến môi trường cho việc thử.

## Nhật ký

### 2026-12-05 · design → plan · Opus
- Phát hiện: hộp hiện tại là `dialog.showMessageBox` ở main, renderer không biết gì; chuỗi chỉ tiếng Việt, không qua i18n.
- Bước kế: chờ user chọn ở cổng duyệt.

### 2026-12-05 · build → verify · Opus
- Quyết định: bỏ hộp native dự phòng; thẻ gửi kèm chữ "đã huỷ" theo ngôn ngữ, main chỉ giữ chữ dự phòng tiếng Anh khi không có cửa sổ.
- Phát hiện khi chạy thật: dòng chi tiết ghi "1 hook SessionStart" → thêm khoá `repoTrust.row.*`.
