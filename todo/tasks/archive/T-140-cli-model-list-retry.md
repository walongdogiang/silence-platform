---
id: T-140
title: Menu model của Codex/agy chỉ có dòng mặc định
type: fix
status: done
phase: verify
area: [studio]
size: S
model: sonnet
depends: [T-132]
branch: fix/T-140-cli-model-list-retry
pr: 199
created: 2026-12-07
updated: 2026-12-07
---

## Ý bạn

- 👤 **Hỏi:** "default model là sao" (ảnh: menu Codex và agy chỉ có dòng "… default model").
- 🤖 **Trả lời:** dòng đó = không gửi model, CLI dùng model mặc định của nó; nhưng danh sách model cụ thể đáng lẽ phải có.
- 👤 **Chọn:** sửa ở chat này, kèm tìm nguyên nhân.
- Nguồn: chat «Ask/Plan có cần menu quyền» (`local_e1f6c0bd`) · 2026-12-07

## Mục tiêu

Menu model của Codex/agy không còn trông như "không có model": đang tải thì nói đang tải, trả rỗng thì hỏi lại.

## Tái hiện

- Studio vừa mở (lõi chưa hỏi agy) → New Agent → mở menu model → bấm agy.
- Mong đợi: thấy danh sách model của agy, hoặc biết là đang tải.
- Thực tế: 0–5 giây đầu chỉ có "agy default model", không báo gì (lõi hỏi agy mất ~5–15 giây, Codex ~2–5 giây). Ngoài ra nếu lõi trả rỗng một lần, Studio nhớ mảng rỗng và không bao giờ hỏi lại (`!modelsByCli[cli]` coi `[]` là đã có).
- Đã kiểm: `CodexBackend.listModels` → 2 model, `AgyBackend.listModels` → 1 model khi gọi tay và qua `models.list` của lõi trong Studio thật. Chưa xác định được vì sao Studio của user lần đó trả rỗng (lõi nuốt lỗi, không có log).

## Tiêu chí xong

- [x] Đang hỏi danh sách → dòng "Loading models…" — kiểm: Studio thật (lõi lạnh, CDP): 300 ms "agy default model | Loading models…", 8 s "agy default model | Gemini 4 Hydrogen"
- [x] Danh sách rỗng được hỏi lại khi chuyển sang AI đó hoặc mở menu — kiểm: `chatPick.test.ts` "needsModelList (T-140)" → xanh
- [x] tsc + vitest Studio xanh — kiểm: `npx tsc --noEmit -p apps/studio` → 0 lỗi; `npm test --workspace @silence/studio` → 448 pass
- [x] Spec cập nhật — kiểm: `npm run check:docs` → OK

## Phát sinh

- Lõi nuốt lỗi khi CLI không trả danh sách model (`manager.ts::cliModelList`): nên ghi một dòng log để lần sau biết vì sao rỗng.
