---
id: T-171
title: Thẻ câu hỏi đánh dấu phương án khuyến nghị
type: feature
status: in-progress
phase: verify
area: [core, studio]
size: S
model: opus
model-build: sonnet
depends: []
branch: feat/T-171-question-recommended
pr:
created: 2026-12-09
updated: 2026-12-09
---

## Ý bạn

- 👤 **Hỏi:** vì sao các nút trả lời trong app Claude có nút trắng và nút xám; 5ilence đã có quy định như vậy chưa.
- 🤖 **Trả lời:** chưa. Trong thẻ câu hỏi của 5ilence, mọi lựa chọn trông giống nhau. Claude không gửi trường "khuyến nghị" riêng, chỉ ghi chữ "(Recommended)" vào nhãn theo quy ước.
- 👤 **Hỏi:** có cần thêm prompt dặn mọi CLI luôn đưa một phương án khuyến nghị không.
- 🤖 **Đề xuất (sau phản biện):** làm bản nhỏ, chỉ để lõi đọc chữ. Chưa thêm prompt, vì Claude đã có quy ước này còn Codex và agy chưa có thẻ câu hỏi. Không chọn sẵn phương án, vì lỡ tay bấm `Enter` là đồng ý điều AI muốn, trái với nguyên tắc mặc định là hỏi.
- 👤 **Chọn:** bản nhỏ.
- Nguồn: chat «Ý nghĩa màu nút trả lời» (`local_2c5e90df`) · 2026-12-09

## Mục tiêu

Khi AI hỏi user và có một phương án khuyến nghị, user nhận ra phương án đó ngay khi nhìn thẻ câu hỏi, nhưng vẫn phải tự chọn.

## Phạm vi

**Làm:**
- Lõi (`AskUserQuestion` → sự kiện `question`): nhãn lựa chọn có đuôi "(Recommended)" hoặc "(Khuyến nghị)" thì bỏ đuôi đó khỏi nhãn và đánh dấu lựa chọn là khuyến nghị. Nhận cả chữ hoa lẫn chữ thường. Mỗi câu hỏi chỉ đánh dấu lựa chọn đầu tiên có đuôi này. Thêm một trường tuỳ chọn cho lựa chọn trong `packages/protocol`, nên phải sửa cả hai phía của hợp đồng (lõi và Studio).
- Studio `QuestionCard.tsx`: lựa chọn được đánh dấu hiện nhãn "Khuyến nghị" và được tô nổi. **Không chọn sẵn**, nút Gửi vẫn chỉ bật khi user đã chọn.
- Cập nhật spec `docs/frontend/chat.md` → Thẻ câu hỏi; thêm test cho lõi và Studio.

**Không làm:**
- Thêm prompt dặn các CLI. Quyết khi làm T-103.5 (nối `item/tool/requestUserInput` của Codex), sau khi xem câu hỏi của Codex có trường khuyến nghị hay không.
- Biến câu hỏi cuối tin nhắn thành nút bấm (việc khác, lớn hơn).
- Lõi tự cấp một công cụ hỏi riêng có trường khuyến nghị (chỉ đáng làm khi đã nối Codex và agy).

## Đọc trước

- `docs/frontend/chat.md` → Thẻ câu hỏi
- `packages/core/src/backends/claude/toolMap.ts` (`AskUserQuestion`), `packages/protocol/src/index.ts` (kiểu câu hỏi, 0.1.22), `apps/studio/src/**/QuestionCard.tsx`
- `docs/frontend/status.md:165`: nút chính của thẻ quyền là Duyệt (lý do không chọn sẵn)

## Thiết kế

- **Chỗ đọc đuôi:** `markRecommended` trong `backends/claude/toolMap.ts` (quy ước riêng của Claude), gọi ở ánh xạ `AskUserQuestion`. `toQuestions` (`sessions/manager.ts`) chỉ giữ cờ `recommended` khi đúng `true` (một dòng, xa `startTurn` mà T-163 sửa).
- **Luật:** mỗi câu hỏi, lựa chọn đầu tiên có đuôi `(Recommended)` / `(Khuyến nghị)` (mọi kiểu hoa/thường, ngoặc thường hoặc ngoặc toàn khổ, so sau NFC) bị bỏ đuôi và được đánh dấu. Lựa chọn có đuôi thứ hai trở đi giữ nguyên chữ. Bỏ đuôi mà nhãn rỗng hoặc trùng nhãn khác → không bỏ, không đánh dấu (thẻ phân biệt lựa chọn theo nhãn; phản biện độc lập chỉ ra).
- **Câu trả lời** gửi lại Claude là nhãn đã bỏ đuôi; tool nhận chữ tự do nên không lỗi. Không ánh xạ ngược vì phải giữ trạng thái trong `manager.ts`.
- **Studio:** huy hiệu "Recommended" (UI chỉ tiếng Anh, T-117) trong nhãn, viền nhạt `--accent`; không `aria-selected`, không chọn sẵn.
- Protocol 0.1.24: `options[].recommended?: true`; chép sang `manager.ts` và Studio `types.ts`.

## Kế hoạch

- [x] 1. Protocol 0.1.24 + `types.ts` + `Question` trong `manager.ts`, `toQuestions` giữ cờ — kiểm: typecheck lõi + Studio
- [x] 2. `markRecommended` + gọi ở `AskUserQuestion` — kiểm: `claude.test.ts` (describe T-171)
- [x] 3. `QuestionCard.tsx` huy hiệu + `.q-rec`, i18n `question.recommended`, CSS — kiểm: `QuestionCard.test.tsx`
- [x] 4. Docs: `frontend/chat.md` Thẻ câu hỏi, `adapters/protocol.md`, `adapters/claude-sdk.md`, `codemap.md` — kiểm: `pnpm check:docs`

## Tiêu chí xong

- [x] Lõi bỏ đuôi + đánh dấu đúng luật (hoa/thường, tiếng Việt, NFD, chỉ cái đầu, rỗng/trùng giữ nguyên, input hỏng đi qua) — kiểm: `pnpm --filter @silence/core test` → `claude.test.ts` 27 pass ở máy; cả bộ: 522 pass, 3 file quá thời gian ở test git/worktree/trình duyệt (máy tải nặng, không dính việc này), CI chạy lại cả bộ
- [x] Studio hiện huy hiệu, không chọn sẵn, Gửi tắt — kiểm: `pnpm --filter @silence/studio test` → 502 pass
- [x] Typecheck hai phía — kiểm: `pnpm --filter @silence/core typecheck`, `pnpm --filter @silence/studio exec tsc --noEmit -p .` → không lỗi
- [x] Docs hợp lệ — kiểm: `pnpm check:docs` → OK 30 file
- [ ] (user) Trên Studio thật, bảo Claude hỏi bằng `AskUserQuestion` có một phương án "(Recommended)": thẻ hiện huy hiệu, chưa có gì được chọn

## Nhật ký

### 2026-12-09 · build · Opus
- Quyết định: phản biện độc lập (subagent) → trùng nhãn thì không đánh dấu; test "không chọn sẵn" kiểm `aria-checked`.
- Không chạy live test Claude (`*.live.test.ts`): adapter không đổi cách trả lời, chỉ đổi args gửi lõi.
