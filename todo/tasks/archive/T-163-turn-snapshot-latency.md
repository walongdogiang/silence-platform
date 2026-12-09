---
id: T-163
title: Tin tới AI chậm vì chụp điểm hoàn tác bằng git mỗi lượt
type: feature
status: done
phase: verify
area: [core]
size: M
model: opus
depends: []
branch: feat/T-163-turn-snapshot-latency
pr: 255
created: 2026-12-08
updated: 2026-12-09
---

## Ý bạn

- 🤖 **Đề xuất:** bớt số lần chạy git mỗi lượt (phát sinh T-159).
- 🤖 **Cảnh báo:** sau khi đo (phản biện), cắt lần gọi chỉ giảm ~40%; hướng mạnh hơn là gửi tin song song với lúc chụp.
- 👤 **Chọn:** đo trước rồi làm song song.
- Nguồn: chat «T-159 stop e2e» (`local_` phiên 51ff4119) · 2026-12-08

## Mục tiêu

Bấm Gửi thì tin tới AI gần như ngay, không mất điểm hoàn tác của lượt. Opus vì chạm luồng xin phép (giữ lệnh đầu tiên của AI tới khi chụp xong) với cả 3 AI.

## Bối cảnh (số đo 2026-12-08, máy đang chạy 3 chat song song)

- Trước khi gửi tin, `manager.ts::startTurn` chờ `s.closing` (chụp cuối lượt trước + so sánh, `sessions/turnFiles.ts`) rồi `takeSnapshot` (`git/snapshot.ts`): ~18 lần chạy git nối tiếp.
- Bản sao repo 5ilence (582 file): chụp đầu lượt 4–7 s (7 git), cuối lượt + so sánh 6–10 s (11 git). Một lần git rỗng 0.2–0.9 s: chi phí chủ yếu là khởi động git. Dùng lại index của repo cho index tạm: không nhanh hơn rõ.
- Một lần `git add` quá hạn 30 s (`GIT_TIMEOUT_MS`): lượt chạy không có điểm hoàn tác, không ai được báo (thấy một lần).
- Repo test e2e một file: 2.6–7.5 s mỗi lượt (T-159 đã nới hạn chờ test lên 20 s).

## Phạm vi

**Làm, theo thứ tự:**
1. Đo trên app thật: lõi ghi số ms của từng bước chụp (đầu lượt, cuối lượt) vào nhật ký/trace; dùng vài ngày. Nếu chờ thật < ~1 s thường xuyên → chỉ làm bước 3, dừng.
2. Gửi tin cho AI ngay, chụp đầu lượt song song; lệnh đầu tiên AI xin chạy (qua `decide`) chờ tới khi chụp xong. Kiểm trước: mọi lệnh sửa file của Claude, Codex, agy đều đi qua lõi trước khi chạy (Claude: hook PreToolUse; Codex/agy chưa kiểm). AI nào không đảm bảo → giữ cách chụp xong rồi mới gửi cho AI đó.
3. Chụp hỏng hoặc quá hạn → báo trong chat ("lượt này không hoàn tác được code"), không im lặng.

**Không làm:** đổi cách lưu điểm hoàn tác (vẫn ref git `refs/silence/snap/…`); cắt bớt lần gọi git chỉ làm nếu rẻ và đi kèm.

## Đọc trước

- `packages/core/src/sessions/manager.ts`: `startTurn` (chờ `s.closing`, `takeSnapshot`, `handle.send`), `decide`, `finishTurn` / `closeTurn`, `afterTurn` / `changedFiles`.
- `packages/core/src/git/snapshot.ts` (`takeSnapshot`, `repoTop`), `sessions/turnFiles.ts`.
- Đường xin phép: `backends/claude/index.ts` (hook PreToolUse), `backends/codex/index.ts` (`approvalPolicy: "untrusted"`), `backends/agy/index.ts` (`toolPermission: "strict"` + kiểm lúc chạy); ADR 0007 → Đã kiểm.

## Số đo bước 1 (2026-12-09, máy đang chạy 3 chat khác)

Không chờ "vài ngày" được (chat tự chạy): đo bằng script gọi thẳng `takeSnapshot` + `turnFiles` (bản build của lõi), mỗi lượt ghi một file.

| Repo | Chụp đầu lượt | Cuối lượt + so sánh |
| --- | --- | --- |
| Bản clone 5ilence (621 file, không `node_modules`) | lần đầu 12.7 s (băm mọi file), sau 0.8–1.9 s | 1.1–2.7 s |
| Worktree 5ilence có `node_modules` + `dist` | 1.1–3.5 s | 3.5–12.5 s |

Kết luận: chờ thật trước khi gửi 2–16 s, không phải < 1 s → làm bước 2 và 3. Từ nay lõi tự ghi số ms vào audit để xem số trên app thật.

## Thiết kế

**Đã chọn** (tự quyết, theo phạm vi đã duyệt):
- Vẫn chờ `s.closing` (chụp cuối lượt trước) **trước** khi ghi bản ghi `user`: thứ tự `chat.jsonl` quyết định rewind/fork (cắt tại bản ghi `user` đầu tiên ≥ lượt) và `buildDelta` cần `turn_files` lượt trước. Thường đã xong lúc user gõ tin; số ms chờ được ghi để biết có cần làm tiếp không.
- Gửi tin cho AI ngay; chụp đầu lượt chạy nền thành `s.snapReady` (promise không bao giờ reject). `decide` chờ `snapReady` trước khi quyết (mọi lệnh, đọc hay sửa: đơn giản và an toàn; AI thường mất vài giây mới xin lệnh đầu nên gần như không tốn).
- Chỉ áp khi `capabilities.decide === "callback"` (Claude, Codex, agy đều là "callback": mọi lệnh sửa file/chạy lệnh của AI là một yêu cầu duyệt chờ lõi trả lời trước khi chạy). Backend khác giữ thứ tự cũ.
- `closeTurn` nhận promise chụp làm tham số (lượt sau thay `snapReady`) và tính "có điểm đầu lượt" sau khi chờ; `afterTurn` cũng chờ (kiểm chứng/review đọc `snapshotTurn`).
- Chụp hỏng: `takeSnapshot` ném lỗi, hoặc trả `null` mà `repoTop` nói đây là repo git → sự kiện `trace` `snapshot_failed` (Studio hiện một dòng hệ thống "Lượt này không hoàn tác được code") + audit `snapshot.failed`. Không phải repo git → im như cũ.
- Đo: audit `snapshot` thêm `ms` (thời gian chụp), `closing_wait_ms`; lệnh đầu phải chờ → `wait_ms`; audit `snapshot_end` ghi ms của chụp cuối lượt + so sánh.

- Stop thả ngay các lệnh đang chờ chụp (`snapStop`), để `decide` từ chối liền; Stop không chờ git.
- `snapReady` được `track`: `settle()` (xoá chat, fork, mở lại) chờ ref ghi xong, không để ref mồ côi.
- "Có phải repo git" lấy từ `s.root` (tính lúc mở chat), không gọi git thêm (git chậm sẽ bị hiểu nhầm là "không phải git").

**Khe hở đã biết, chấp nhận** (không phải lệnh của AI): hook trong settings của Claude (UserPromptSubmit, SessionStart) và lệnh `!` trong slash command chạy ngoài `decide`; công cụ MCP của user có `readOnlyHint` chạy không hỏi trên Codex. Nếu chúng sửa file trong vài giây đầu, sửa đó có thể nằm trong điểm đầu lượt (rewind không hoàn tác nó). agy chỉ tự ghi trong thư mục agy của lõi; lệnh nào chạy không hỏi thì agy bị chặn (kiểm lúc chạy).

**Đã bỏ:** dùng lại `.git/index` cho index tạm (phản biện gợi ý; đã thử ở T-159, không nhanh hơn rõ: chi phí chính là khởi động git); cổng chỉ chờ tới `write-tree` (lệnh đầu sẽ thấy `snapshotTurn` chưa đặt, thẻ quyền báo sai "không hoàn tác được"); phát hiện hook `UserPromptSubmit` để giữ thứ tự cũ (bỏ sót hook của plugin/managed settings, nên không "chứng minh" được gì thêm); chụp cuối lượt trước song song (đảo thứ tự `chat.jsonl`, hỏng rewind/fork); chỉ chờ lệnh sửa (phân loại "chỉ đọc" có thể sai, ví dụ lệnh shell lạ); hạn chờ riêng ở cổng (`git` đã có hạn 30 s mỗi lần gọi; cũ còn chặn cả việc gửi tin).

## Kế hoạch

1. [x] `manager.ts`: tách chụp đầu lượt thành hàm nền (`startSnapshot`) trả promise không reject, đo ms, ghi audit, báo hỏng; `startTurn` gửi ngay khi backend "callback", ngược lại chờ như cũ. Kiểm: test lõi.
2. [x] `decide` chờ `snapReady` (đọc `cardGen` trước), ghi `wait_ms` lần đầu; `closeTurn` / `afterTurn` chờ trước khi đọc `snapshotTurn`; `closing` ghi ms. Kiểm: test lõi.
3. [x] Studio `App.tsx`: `trace` `snapshot_failed` → dòng hệ thống (i18n vi/en). Kiểm: vitest Studio + tsc.
4. [x] Test lõi: gửi trước khi chụp xong; lệnh đầu chờ chụp; `mcpOnly` giữ thứ tự cũ; chụp hỏng → `snapshot_failed`, không git → không báo; Stop lúc đang chụp → ngắt CLI; sửa test T-110 (dừng lúc đang chờ chụp cuối lượt trước).
5. [x] Docs: `docs/codemap.md` (dòng snapshot), spec `docs/frontend/chat.md` nếu có mục dòng hệ thống; `pnpm check:docs`.

## Tiêu chí xong

- [x] Tin tới CLI trước khi chụp đầu lượt xong (Claude/Codex/agy), lệnh đầu tiên chờ chụp xong — kiểm: `pnpm --filter @silence/core test` (test mới trong `manager.test.ts`) → `manager.test.ts` 36 pass
- [x] Backend không "callback" giữ thứ tự cũ — kiểm: như trên → pass (test mới + test T-110 chạy với `mcpOnly`)
- [x] Chụp hỏng/quá hạn → chat có dòng báo, không git → không — kiểm: test lõi + vitest Studio → pass, Studio 501 pass
- [x] Số ms chụp đầu/cuối lượt, chờ closing, chờ của lệnh đầu nằm trong audit — kiểm: test lõi đọc `audit.jsonl` → pass
- [x] typecheck + test lõi, tsc + vitest Studio xanh — kiểm: lệnh trong AGENTS.md → Test theo phạm vi → typecheck xanh; test lõi 521 pass, 4 test git quá giờ lúc máy chạy test của 2 chat khác, chạy riêng đều pass; CI của PR #255 xanh; Studio tsc xanh, vitest 501 pass
- [ ] (user) Trên Studio thật: gửi tin trong repo lớn, chữ AI hiện ngay; `audit.jsonl` có `ms`

## Nhật ký

### 2026-12-09 · design → build · Opus
- Quyết định: bước 1 đo bằng script thay vì dùng vài ngày (chat tự chạy, không chờ được); số ở mục Số đo.
- Quyết định: không song song chụp cuối lượt trước (thứ tự `chat.jsonl`).
- Bước kế: bước 1–2 của Kế hoạch.

### 2026-12-09 · build → verify · Opus
- Phản biện độc lập (agent, chỉ có vấn đề + dữ kiện): không có lỗi chặn; đã áp: truyền promise vào `closeTurn`, `track` bản chụp, Stop không chờ git, `s.root` thay `repoTop`; ghi rõ khe hở hook Claude / Codex chỉ đọc / agy kiểm sau.
- Test T-110 cũ (Stop lúc chụp → CLI không nhận tin) giờ chạy với backend `mcpOnly` (thứ tự cũ); với "callback" Stop lúc chụp = ngắt CLI (test mới).

### 2026-12-09 · CI e2e · Opus
- Phát hiện: e2e `rewind.spec.ts` ghi file ngay khi chữ AI hiện → giờ file vào điểm đầu lượt (tin đi trước khi chụp xong); test chờ lệnh `echo slow` chạy rồi mới ghi. Hệ quả thật: sửa tay trong vài giây đầu lượt nằm trong điểm hoàn tác.
- Phát hiện: `approval-expired` hỏng lần chạy đầu (chụp lạnh > 3 s, AI giả chết trước khi thẻ hiện); AI giả đọc một file trước khi xin lệnh. `pnpm studio:e2e` 10/10 xanh.
