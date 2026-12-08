---
id: T-107
title: Thẻ duyệt cũ hết hạn khi CLI sập hoặc khởi động lại
type: fix
status: done
phase: verify
area: [core, studio]
size: S
model: opus
model-build:
depends: []
branch: fix/T-107-stale-approval
pr: 238
created: 2026-12-04
updated: 2026-12-09
---

## Ý bạn

- 👤 **Yêu cầu:** đánh giá repo free-claude-code (FCC), xem 5ilence có gì đáng học.
- 🤖 **Đề xuất:** FCC gắn mỗi lần mở CLI một mã "generation"; CLI chết/mở lại thì thẻ duyệt của đời cũ chuyển "hết hạn", không gửi câu trả lời vào tiến trình mới. 5ilence chưa thấy chỗ xử lý tương tự (adapter chỉ báo `backend_crashed`, chưa kiểm Studio).
- 👤 **Chọn:** ghi thành việc riêng.
- Nguồn: chat đánh giá free-claude-code · 2026-12-04

## Mục tiêu

Khi Claude, Codex hoặc agy sập hay được mở lại giữa lúc đang chờ duyệt, thẻ duyệt cũ trong Studio không treo và câu trả lời không đi vào tiến trình mới. Model `opus` vì chạm quyền (Auto/Manual) và race.

## Phạm vi

**Làm:** test tái hiện trước (adapter giả: yêu cầu duyệt đang chờ → tiến trình chết → user trả lời); thấy lỗi thì sửa ở lõi (`decide`/adapter) và Studio (thẻ chuyển "hết hạn", kèm lý do). Không có lỗi → ghi kết quả kiểm, đóng việc.
**Không làm:** đổi chế độ quyền, Risk Engine.

## Bối cảnh

- Code tham khảo (AGPL, chỉ học ý, không chép): `src/free_claude_code/application/code_sessions/service.py` của Alishahryar1/free-claude-code (`generation`, `expire_answer`).
- Adapter 5ilence: `packages/core/src/backends/{claude,codex,agy}/index.ts` (`onExit`, `backend_crashed`).

## Tái hiện

Test `packages/core/src/sessions/staleApproval.test.ts` (CLI giả, điều khiển được tool call và lúc chết), `claude.test.ts`, `jsonRpc.test.ts`. Kết quả trước khi sửa (4 đỏ):

- **Không lỗi (đã an toàn từ trước):** câu trả lời cũ không thể vào tiến trình mới. Mỗi thẻ có `request_id` ngẫu nhiên riêng; mỗi tiến trình CLI có adapter và kênh JSON-RPC / closure hook riêng; `finishTurn` → `denyPending` từ chối thẻ đang chờ khi lượt kết thúc; Studio gỡ thẻ khi nhận `done`. Trả lời thẻ cũ → `{ ok: false }`.
- **Lỗi 1 (thẻ treo):** CLI chết đúng lúc lõi đang dựng thẻ (thẻ ghi file chờ đọc diff) → thẻ hiện ra **sau** `done` và treo, lệnh gọi không bao giờ được trả lời (test hết giờ 30s). Manual hay gặp hơn (mọi lệnh ghi đều hỏi).
- **Lỗi 2 (Claude):** luồng SDK kết thúc êm (CLI thoát mã 0) giữa lượt, không có `result` → không có `turn.end` → lượt và thẻ treo.
- **Lỗi 3 (Codex/agy):** câu trả lời quyết định sau khi tiến trình đã thoát vẫn được ghi vào stdin đã chết.
- **Lỗi 4 (audit + Studio):** thẻ hết hạn được ghi "user từ chối"; Studio bỏ qua `{ ok: false }` nên vẫn ghi "Allowed · this once" dù không có gì chạy.

## Thiết kế

- **Thế hệ thẻ** `cardGen` trên mỗi chat (lõi): `denyPending` (lượt kết thúc, Stop, đóng chat) tăng nó và trả thẻ đang chờ bằng `"expired"`. `decide` đọc thế hệ trước mọi `await`; `askUser` / `askQuestion` không hiện thẻ nếu thế hệ đã đổi. Đây là ý "generation" của FCC nhưng theo lượt, vì 5ilence không tự mở lại CLI giữa lượt.
- **Chỉ cho phép khi trả lời rõ ràng:** `decideInner` và `gateVerify` chỉ chạy lệnh khi câu trả lời là `allow_once` / `allow_always`; mọi giá trị khác (kể cả `"expired"`) là từ chối. Hết hạn ghi `deny` · `policy` · `{ expired: true }`; sau Stop ghi như T-110 (`user` · `stopped`).
- **Adapter:** `RpcPeer.answer` (Codex, agy) không ghi sau khi tiến trình thoát; Claude: luồng kết thúc khi `turnOpen` → `backend_crashed` + `turn.end`.
- **Studio:** `done` khi thẻ còn mở → dòng `sys` "Approval expired: the AI stopped / the turn ended before you answered. Not run: …"; trả lời nhận `{ ok: false }` → "Too late: …", không ghi Allowed/Denied. Không đổi protocol (`ok` đã có).
- **Đã thử, bỏ:** chặn `decide` khi `!s.running` — sai với bước verify và review chạy sau `finishTurn`.

## Kế hoạch

- [x] 1. Test tái hiện đỏ: `staleApproval.test.ts` (Auto + Manual + câu hỏi), `claude.test.ts`, `jsonRpc.test.ts`
- [x] 2. Lõi: `cardGen`, `"expired"`, chỉ cho phép khi allow rõ ràng (`manager.ts`)
- [x] 3. Adapter: `RpcPeer.answer`, Claude `turnOpen`
- [x] 4. Studio: `answerExpired`, `expiredPermText`, case `done`, `answerCorePerm`, `answerQuestion`
- [x] 5. Docs: `docs/frontend/chat.md` (thẻ hết hạn), `docs/codemap.md`

## Tiêu chí xong

- [x] Test tái hiện: đỏ trước, xanh sau — kiểm: `npx vitest run src/sessions/staleApproval.test.ts src/backends/claude/claude.test.ts src/backends/shared/jsonRpc.test.ts` → trước: 4 đỏ; sau: 31/31 xanh
- [x] Hết hạn không bao giờ thành cho phép, câu trả lời cũ bị từ chối (`ok: false`), không thẻ nào hiện sau khi lượt kết thúc — kiểm: `staleApproval.test.ts` 3/3
- [x] Typecheck lõi + test lõi xanh — kiểm: `npm run typecheck --workspace @silence/core` sạch; `npm test --workspace @silence/core` 490 pass, 2 đỏ do máy tải nặng (playwright suite, worktrees T-149 hết giờ), chạy lại riêng 5/5 file xanh; `vitest run src/sessions src/backends` 217 pass sau lần sửa cuối
- [x] Studio typecheck + test xanh — kiểm: `npx tsc --noEmit -p apps/studio` sạch; `npm test --workspace @silence/studio` 472 pass (lần chạy cuối ghi ở PR)
- [x] Docs hợp lệ — kiểm: `npm run check:docs` → OK 30 file
- [x] (user) Trên Studio thật: CLI chết khi thẻ đang hiện → thẻ biến mất, có "Approval expired: the AI stopped…" — kiểm (2026-12-09, theo lời nhờ của user, bằng Playwright thay cho Task Manager): `npm run studio:e2e` với AI giả `crash`, `e2e/approval-expired.spec.ts`. Lần đầu đỏ: câu giải thích bị gập trong "Worked for…" nên không thấy → chuyển vào thẻ lỗi (`withExpiredNotes`); sau sửa 8/8 xanh

## Tự rà (thiết kế + code)

Checklist: từ chối/hết hạn không thành cho phép · race trả lời ↔ thoát · Auto/Manual (Bypass qua cùng đường) · cả 3 CLI · hai phía hợp đồng · docs/codemap · test.

- **Vòng 1:** (a) lý do gửi agent nhắc "CLI stopped or restarted" sai khi đóng chat → đổi thành trung tính; (b) bấm thẻ đúng lúc lượt kết thúc có thể in hai dòng "hết hạn" → chỉ in "Too late" khi thẻ còn trên màn hình. `gateVerify` cũng phải coi `"expired"` là từ chối → đổi sang "chỉ allow rõ ràng".
- **Vòng 2:** race user bấm Allow trước khi CLI chết → lõi ghi allow, adapter không ghi được vào tiến trình đã chết (Codex/agy bỏ qua, Claude closure chết) → không có gì chạy, không tới tiến trình mới. Delegate con dùng `decide` của chat cha → cùng thế hệ, hết hạn theo lượt cha. Review/verify sau lượt không qua kiểm thế hệ (`gen` không truyền) → không bị ảnh hưởng. Thẻ đếm ngược Bypass hết giờ rồi lượt kết thúc → dòng "turn ended before you answered" vẫn đúng. Protocol không đổi; thẻ Engine Rust (đóng băng) không đụng. Không ra điểm mới → dừng.

## Phát sinh

- Lõi không tự mở lại CLI sau `backend_crashed`: tin kế tiếp gửi vào handle đã chết và lỗi lại (Codex/agy "not running"). Có thể là việc riêng: tự khởi động lại CLI (resume) ở lượt sau.

## Nhật ký

### 2026-12-09 · Opus
- Quyết định: thế hệ theo lượt (`cardGen`), không theo tiến trình, vì handle chỉ đổi giữa các lượt (rewind/summarize/đổi CLI đều chặn khi đang chạy).
- Phát hiện: lần chạy cả bộ test lõi có 2 đỏ do tải máy (3 chat chạy song song); chạy lại riêng xanh.
