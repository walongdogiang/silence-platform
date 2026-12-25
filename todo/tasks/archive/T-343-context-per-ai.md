---
id: T-343
title: Context theo từng AI — % cho Claude, Codex, agy; bảng theo từng AI; chia nhóm
type: feature
status: done
phase: verify
area: [core, studio]
size: M
model: opus
effort: high
effort-build: medium
depends: []
branch: feat/T-343-context-per-ai
created: 2026-12-26
updated: 2026-12-26
---

## Ý bạn

- 👤 **Hỏi:** "Phần Context ở 5ilence nên giữ hay nên bỏ, nếu giữ thì cách tính sao, và có chia ra giống Claude được không", có áp dụng cho Codex và agy không.
- 🤖 **Đề xuất:** giữ; vòng theo AI đang chọn, mỗi AI một dòng, không cộng tổng.
- 👤 **Muốn:** AI nào chưa có hoặc yếu thì 5ilence xây phần bù "cho đầy đủ giống Ai còn lại".
- 👤 **Chọn:** thêm hai bước (T-343, T-344) và làm luôn, kế hoạch high, code medium, git low · 2026-12-26

## Mục tiêu

User biết từng AI trong chat sắp đầy chưa và cái gì đang chiếm chỗ. Hiện chỉ Claude có số; Codex và agy hiện "0% Full · ~0 / 0"; câu "auto-summarizes at 70%" sai (mốc của Engine cũ).

## Phạm vi

**Làm:** số đo cho Codex, agy; kết quả `session.context` theo từng AI, còn sau khi mở lại app; nhóm như `/context` của Claude kèm danh sách file bộ nhớ, công cụ MCP, agent; nhóm suy ra cho Codex, agy; sửa chữ sai.
**Không làm:** nút nén (T-344); điện thoại; ước lượng khi chưa có số đo.

## Đọc trước

- `packages/core/src/backends/claude/context.ts` → `toContextSnapshot`; `sessions/manager.ts` → `context`, `finishTurn`, `switchCli`, `summarizeTurns` (ghi `link` rỗng); `store/chatLog.ts` → `link`.
- `apps/studio/src/renderer/contextUsage.ts`, `components/Composer.tsx` (`ctx-report`), `App.tsx` (effect gọi `session.context`); `docs/frontend/composer.md` → vòng context.
- T-032.4 (số của Claude), T-220 (đóng bảng), T-103.5 (đổi AI).

## Bối cảnh

Đo thật 2026-12-26 (Claude Agent SDK, codex 0.178.0, agy 1.6.0):
- **Claude:** used + buffer + free = cửa sổ (400 000), nên `free` = phần còn lại tới khi tự nén.
- **Codex:** `thread/tokenUsage/updated` sau mỗi lần gọi model: `last.totalTokens` (đang chiếm), `modelContextWindow`. `total` là cộng dồn, không dùng. Ngay sau khi nén, `last` chỉ có `totalTokens` (ước lượng của Codex).
- **agy:** `usage_update` `used`/`size` sau mỗi lần gọi; bản đầu lúc mở phiên là `used: 0` (chưa đo). `_meta.antigravity.turnUsage` cộng dồn trong lượt; bản khác 0 đầu tiên của phiên = lần gọi đầu, `inputTokens` ~9 500 dù câu hỏi rất ngắn.

## Thiết kế

**Đã chốt** (sau một vòng phản biện độc lập)
- `session.context` → `{ ais: ContextUsage[] }`; mỗi AI: `cli`, `current`, `turn`, `used`, `window`, `model`, `measured`, `rows`. Bỏ `parts` (chỉ Studio dùng, đi cùng lõi). Protocol 0.1.41. Chat chưa mở trong lõi → đọc từ bản ghi, không báo lỗi.
- `rows: { id, kind: used|buffer|free|deferred, tokens, approx?, items? }`. Claude: id của SDK, `items` từ chính câu trả lời `summary`.
- Codex, agy **đẩy** số đo: sự kiện backend `context { used, window, input? }` sau mỗi lần gọi model. Lõi giữ trên `Session`, nên không mất khi tách worktree giữa lượt hay mở lại phiên.
- Nền: phiên mới thì lõi nhớ ước lượng tin đầu; số `input` đầu tiên sau đó − ước lượng = `base`; `messages` = phần còn lại. Cả hai `approx`. Không biết nền → không có `rows`.
- Lưu: bản ghi `context { turn, cli, used, window, model, base?, rows? }` trong `chat.jsonl`. Codex, agy: chụp ở `finishTurn`, ghi trong `closeTurn`. Claude: hỏi sau khi đóng lượt, tối đa 2 giây, bỏ khi phiên đã đổi hoặc lượt mới đã mở; đổi AI thì chờ lần hỏi này.
- Bản ghi đứng trước `link` của cùng AI thì bỏ. Rewind xoá số đang giữ trong bộ nhớ.
- AI giữ chat: số trực tiếp → bản ghi cuối → chưa đo. AI khác: bản ghi cuối, kèm số lượt.
- Vòng theo AI đang chọn ở menu, kể cả khi chưa gửi tin cho AI đó. Làm mới thêm khi mở bảng và sau rewind.

**Đã bỏ:** cộng tổng các AI (đếm lặp); hỏi số của Codex, agy ở cuối lượt (mất nền khi đổi phiên giữa lượt); dòng riêng cho phần chuyển giao (không biết lúc nào AI đã nén nó, sai số lớn); hỏi Claude trong lúc đóng lượt (chặn tin gửi nhanh, xoá chat, tắt app).

## Kế hoạch

1. [x] Protocol, `backends/types.ts`: kiểu mới — typecheck.
2. [x] Claude `context.ts`: `rows` + `items` — `claude.test.ts`.
3. [x] Codex, agy: phát `context` — `codex.test.ts`, `agy.test.ts`.
4. [x] `sessions/contextMeter.ts` (thuần): `estTokens`, `rowsOf`, `latestContexts` — `contextMeter.test.ts`.
5. [x] `manager.ts`, `chatLog.ts`: giữ, ghi, trả số — `context.test.ts`.
6. [x] Studio: `contextUsage.ts`, `components/ContextPanel.tsx`, `Composer.tsx`, `App.tsx`, chữ, css — vitest, e2e.
7. [x] Docs, rule `frontend-composer.md`, codemap.

## Tiêu chí xong

- [x] Codex và agy có số đang chiếm và cửa sổ; agy `used: 0` lúc mở và số lượt cũ của Codex lúc resume không thành nền — kiểm: `codex.test.ts`, `agy.test.ts`, `context.test.ts` → 5 file, 168 pass
- [x] Chat nhiều AI: mỗi AI giữ số riêng, còn khi chat chưa mở lại trong lõi; `link` mới hoặc rỗng làm số cũ mất — kiểm: `context.test.ts` → 8 pass
- [x] Nhóm cộng đúng bằng tổng, không âm; Claude không trả lời thì gửi, xoá, tắt vẫn chạy — kiểm: `contextMeter.test.ts`, `context.test.ts` → pass
- [x] Bảng: dòng từng AI, nhóm của Claude mở được danh sách, "chưa có số đo" thay 0%, không còn câu 70% — kiểm: vitest Studio, e2e `context.spec.ts`, ảnh chụp → vitest pass (6 test `gitPatch` quá giờ khi máy tải nặng, chạy riêng thì pass), e2e pass, đã xem 3 ảnh
- [ ] Codex và agy thật trả số qua adapter — kiểm: chạy tay test live → **chưa đạt đủ**: Codex (và Claude) pass; agy chưa chạy được vì hết hạn mức. User chọn merge trước, thử agy sau (2026-12-26) → T-346
- [ ] Toàn bộ test lõi và e2e (CI)

## Nhật ký

### 2026-12-26 · kế hoạch · Opus
- Phản biện độc lập 1 vòng: 5 lỗi nặng, 6 lỗi vừa ở T-343, đã sửa vào Thiết kế. Bản sửa chưa được rà lại.
- Quyết định: giữ danh sách con của Claude (có sẵn trong câu trả lời `summary`), bỏ dòng phần chuyển giao.
- Đo thật qua lõi (`context.live.test.ts`): Claude và Codex đạt. agy hết hạn mức lúc đo (còn ~139 giờ), chỉ kiểm được dạng gói tin thô: `used 9523`, `turnUsage.inputTokens 9510`, khớp `agy.test.ts`.
- Phát hiện: rewind mà phiên Claude phải mở mới thì trước đây không ghi `link` rỗng, nên mở lại app sẽ nối tiếp phiên chưa cắt; sửa luôn vì số context cũng dựa vào `link`.

## Phát sinh

- agy hết hạn mức thì trả câu báo như một câu trả lời thường (`end_turn`), nên bước kiểm `strict` hiểu nhầm là agy không hỏi quyền và khoá agy tới khi mở lại app, với lời báo sai lý do. Lỗi có từ trước.
