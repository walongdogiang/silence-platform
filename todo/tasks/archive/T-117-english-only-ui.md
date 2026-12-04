---
id: T-117
title: Giao diện Studio chỉ tiếng Anh, bỏ tiếng Việt và mục chọn ngôn ngữ
type: chore
status: done
phase: verify
area: [studio, core, docs]
size: M
model: opus
model-build: sonnet
depends: []
branch: chore/T-117-english-only-ui
pr: 172
created: 2026-12-05
updated: 2026-12-05
---

## Ý bạn

- 👤 **Hỏi:** nên chỉ một ngôn ngữ UI là tiếng Anh không, hai ngôn ngữ có làm nặng máy không.
- 🤖 **Trả lời:** không nặng (phần tiếng Việt ~60 KB, dưới 1% bundle); cái giá là bảo trì (mỗi chữ viết hai lần, test riêng, duyệt chữ hai lần).
- 👤 **Chọn:** "Chuyển sang chỉ tiếng Anh, tôi thêm thành một việc trong todo/ và làm ngay".
- Nguồn: chat T-116 (`63bcc4ea`) · 2026-12-05

## Mục tiêu

Mọi chữ trên giao diện Studio là tiếng Anh, không còn bộ chữ tiếng Việt hay mục chọn ngôn ngữ; thêm chữ UI mới chỉ viết một lần. Câu trả lời của agent và tài liệu không đổi.

## Phạm vi

**Làm:** bỏ từ điển `vi` (+ `RISK_VI`) và mục Settings → Ngôn ngữ; chữ tiếng Việt còn cứng trong code hiện trên UI (thông báo desktop ở main, cảnh báo hồ sơ và câu "Plan được nộp…" của lõi); sửa test đang kiểm chữ tiếng Việt; spec i18n + rule frontend.
**Không làm:** ngôn ngữ trả lời của agent; tài liệu `docs/` vẫn viết tiếng Việt; AGENTS/CLAUDE.md (kit đóng băng, và "nói với user tiếng Việt" là chuyện chat).

## Đọc trước

- `apps/studio/src/renderer/i18n.ts` (~2.070 dòng: `en`, `vi`, `RISK_EN`, `RISK_VI`, `translate`, `LangContext`, `useT`); `theme/appearance.ts` (`Appearance.lang`, `applyAppearance` đặt `<html lang>`); `components/settings/GeneralSection.tsx` (hàng Ngôn ngữ); `settingsIndex.ts` (mục tìm kiếm `lang`).
- `App.tsx`: `translator(appearance.lang)`, `LangContext.Provider`, `ui_lang` gửi kèm `session.prompt`.
- Chữ tiếng Việt cứng hiện trên UI: `apps/studio/src/main/notify.ts` (thông báo desktop), `packages/core/src/sessions/personal.ts` (cảnh báo ở Settings → Hồ sơ), `packages/core/src/sessions/manager.ts` (plan rỗng).
- Giữ nguyên vì khớp chữ người dùng gõ, không phải chữ hiển thị: từ khoá tiếng Việt trong `settingsIndex.ts` và `modes.ts`, tên cũ "Đoạn chat"/"Đoạn chat mới" trong `ChatHistoryPanel.tsx` (chat đã lưu từ trước), regex `lỗi:` trong `errorCopy.ts`.
- Test đang dùng `LangContext value="vi"` hoặc `translator("vi")`: ~12 file (`langSweep`, `Composer`, `DiffCard`, `DiffPane`, `ChapterNav`, `ChatHistoryPanel`, `chatMeta`, …).

## Thiết kế

- **Giữ cơ chế khoá chữ** (`t("key")`, `useT()`), chỉ bỏ ngôn ngữ thứ hai: không phải sửa hàng trăm chỗ gọi, chữ vẫn gom một nơi.
- `Lang` chỉ còn `"en"`; `appearance.lang` đã lưu là `"vi"` thì bỏ qua (đọc lại thành mặc định), không cần chuyển dữ liệu.
- **Thôi gửi `ui_lang`** kèm `session.prompt`: trường này chỉ để agent đoán ngôn ngữ trả lời khi tin nhắn không rõ ("ok"); gửi "en" sẽ kéo agent trả lời tiếng Anh dù bạn viết tiếng Việt. Lõi đã coi trường này là tuỳ chọn.
- Docs: viết lại `docs/frontend/i18n.md` thành "UI chỉ tiếng Anh, cách thêm chữ"; sửa rule `.claude/rules/frontend-boundary.md`. Nhãn UI trích trong các spec khác (vd "Cho phép", "Xem n mục") đổi sang chữ tiếng Anh đang dùng.

## Kế hoạch

1. [x] `i18n.ts`: xoá `vi`, `RISK_VI`, `LANGS` còn English; `Lang = "en"`; test i18n sửa theo — kiểm: `i18n.test.ts`
2. [x] Settings: bỏ hàng Ngôn ngữ (`GeneralSection.tsx`), mục tìm kiếm `lang`, khoá chữ chỉ dùng cho hàng đó; `appearance.ts` bỏ qua `lang` cũ — kiểm: tsc + test appearance
3. [x] `App.tsx`: bỏ `ui_lang` và `langRef`; `<html lang="en">` — kiểm: tsc
4. [x] Chữ cứng tiếng Việt → tiếng Anh: `main/notify.ts`, `core/sessions/personal.ts`, `core/sessions/manager.ts` (+ test của chúng) — kiểm: test lõi + Studio
5. [x] Test đang kiểm chữ tiếng Việt chuyển sang chữ tiếng Anh; `langSweep` giữ phần "không có chữ tiếng Việt trên UI" — kiểm: `npm test --workspace @silence/studio`
6. [x] Docs + rule: `docs/frontend/i18n.md`, `.claude/rules/frontend-boundary.md`, nhãn trích trong spec frontend, `docs/adapters/protocol.md` (dòng `ui_lang`) — kiểm: `npm run check:docs`, `npm run check:rules`

## Tiêu chí xong

- [x] Không còn từ điển tiếng Việt và mục chọn ngôn ngữ; Settings → Chung không có hàng Ngôn ngữ — kiểm: `rg "const vi\b|RISK_VI" apps/studio/src` rỗng + test GeneralSection/langSweep → rỗng, test xanh
- [x] Giao diện không hiện chữ tiếng Việt ở các màn đã có trong `langSweep` — kiểm: `langSweep.test.tsx` → xanh (thêm kiểm không còn chữ Việt trong `i18n.test.ts`)
- [x] Thông báo desktop, cảnh báo hồ sơ, câu plan rỗng là tiếng Anh — kiểm: test `notify`, `personal`, `manager` → xanh
- [x] Không còn gửi `ui_lang` — kiểm: `rg ui_lang apps/studio/src` rỗng → rỗng
- [x] Typecheck + test xanh (Studio 59 file / 390 test, lõi 326 test + 6 skip) — kiểm: `npx tsc --noEmit -p apps/studio`, `npm test --workspace @silence/studio`, `npm run typecheck --workspace @silence/core`, `npm test --workspace @silence/core`
- [x] Docs + rule — kiểm: `npm run check:docs`, `npm run check:rules` → 29 docs OK, 5 rule OK
- [ ] (user) Mở Studio thấy toàn tiếng Anh, Settings không còn mục Ngôn ngữ

## Nhật ký

### 2026-12-05 · design → plan · Opus
- Phát hiện: chữ tiếng Việt cứng còn ở main (`notify.ts`) và lõi (`personal.ts`, `manager.ts`); phần còn lại nằm trong `i18n.ts`.
- Bước kế: chờ user duyệt ở cổng.

### 2026-12-05 · build → verify · Opus
- Quyết định: giữ cơ chế khoá chữ (`useT`, `LangContext`), `Lang` chỉ còn "en"; test đổi biến `vi` thành `enT`.
- Quyết định: nhãn UI tiếng Việt trích trong `docs/frontend/*.md` (128 chỗ) đổi tự động sang chữ tiếng Anh cùng khoá; từ ngắn (<5 ký tự) giữ vì có thể là văn xuôi.
- Phát sinh: không.
