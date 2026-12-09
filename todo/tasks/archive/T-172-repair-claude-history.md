---
id: T-172
title: Sửa lịch sử chat Claude hỏng trước khi mở lại
type: fix
status: done
phase: verify
area: [core, studio]
size: M
model: opus
model-build: sonnet
depends: []
branch: fix/T-172-repair-claude-history
pr: 268
created: 2026-12-09
updated: 2026-12-10
---

## Ý bạn

- 🤖 **Đề xuất:** học từ ShanFlow: chat Claude có khối chữ rỗng hoặc ảnh base64 quá lớn (~7 MB) trong lịch sử thì API từ chối mọi lượt sau, chat chết vĩnh viễn; sửa lịch sử trước khi mở lại, báo số chỗ đã sửa.
- 👤 **Chọn:** "Bắt đầu T-172", tự rà / phản biện đề xuất rồi làm tới merge, không hỏi.
- Nguồn: chat «task tiếp theo» · 2026-12-10

## Mục tiêu

Một chat Claude có lịch sử bị API từ chối (lỗi 400 vì khối chữ rỗng hoặc ảnh quá 5 MB) không chết vĩnh viễn: lõi sửa file lịch sử của Claude rồi chạy tiếp, user thấy một dòng báo đã sửa mấy chỗ.

## Phạm vi

**Làm:** sửa file transcript của Claude (`~/.claude/projects/<thư mục>/<session>.jsonl`) mỗi khi lõi nối tiếp (resume) một phiên Claude; nhận ra lỗi 400 do lịch sử hỏng giữa chat và nối lại phiên (kèm sửa) ở tin nhắn kế; dòng hệ thống trong chat.
**Không làm:** ảnh quá kích thước điểm ảnh (> 8000 px, cần giải mã ảnh); Codex/agy; tự gửi lại tin nhắn bị lỗi.

## Đọc trước

- `packages/core/src/backends/claude/index.ts` → `ClaudeBackend.start`, `ClaudeSession.onMessage` (case `assistant`, field `error`).
- `packages/core/src/sessions/manager.ts` → `startHandle`, `startTurn`, `switchCli` (mẫu đóng/mở lại handle), `onEvent` (case `compacted` → `trace`).
- `apps/studio/src/renderer/App.tsx` → nhánh `trace` `snapshot_failed` (mẫu dòng hệ thống); `i18n.ts`.
- Đường dẫn transcript: SDK `sdk.mjs` → thư mục = cwd thay ký tự không phải chữ/số bằng `-`; dài hơn 200 ký tự thì cắt + hash (không chép hash, quét thư mục thay).

## Bối cảnh

- Ý tưởng từ ShanFlow (T-172 ở Later, 2026-12-09). Chưa gặp thật trên Studio.
- Gửi tin ở Studio đã chặn ảnh > 5 MB và tin rỗng (`parseImages`, `prompt`), nên chỗ hỏng đến từ nơi khác: kết quả tool (ảnh từ MCP, Read), lượt bị ngắt, phiên `claude` ở terminal được mở trong Studio.

## Thiết kế

Đã chọn **sửa file khi resume + nối lại phiên khi gặp lỗi 400** (thay cho chỉ sửa khi mở lại: user sẽ thấy lỗi lặp mà không biết phải đóng/mở lại chat).

1. **`backends/claude/repair.ts`** (mới):
   - `findTranscript(claudeDir, cwd, id)`: thử `projects/<cwd đã thay ký tự>/<id>.jsonl`, không có thì quét `projects/*/<id>.jsonl` (id là UUID, không trùng). Không thấy → bỏ qua.
   - `repairTranscript(file)`: đọc, chỉ parse dòng qua bộ lọc rẻ (có `"text":""`/chữ trắng, hoặc dòng > 5 MiB); sửa trong `message.content` của dòng `user`/`assistant` và mảng `content` của khối `tool_result`:
     - khối `text` chỉ có khoảng trắng → bỏ; nếu là khối duy nhất thì thay bằng `(empty)` (không để mảng rỗng, không xoá dòng để giữ chuỗi `parentUuid`).
     - khối `image` base64 dài hơn 5 MiB → thay bằng khối text `[image removed by 5ilence: N MB, over the API's 5 MB limit]`.
   - Có sửa → kiểm file chưa đổi (size + mtime) kể từ lúc đọc (đổi thì bỏ, không ghi), chép bản gốc sang `<id>.jsonl.<thời điểm>.5ilence-bak` (không mất dữ liệu; đuôi không phải `.jsonl` nên Claude không coi là phiên), ghi file tạm rồi rename. Dòng không sửa giữ nguyên từng byte.
2. **`ClaudeBackend.start`**: có `resume` → sửa trước khi gọi `query` (lỗi khi sửa chỉ `console.warn`, không chặn mở chat); có sửa → phát sự kiện backend mới `history.repaired {emptyText, images}`.
3. **Lỗi giữa chat**: tin `assistant` có `error: "invalid_request"` và chữ khớp lỗi lịch sử (`text content blocks must`, `image exceeds`, `image.source.base64`) → phát `history.broken`. Lõi đặt cờ; tin nhắn kế: đóng handle, mở lại bằng resume cùng phiên (bước 2 sửa file), rồi gửi tin. Nhận nhầm chỉ tốn một lần mở lại phiên.
4. **Lõi → Studio**: `history.repaired` → `trace` `history_repaired` + một bản ghi audit; Studio hiện dòng hệ thống "Repaired Claude's chat history: …".

Tự phản biện (2026-12-10): giữ thiết kế. Bỏ phần lỗi giữa chat thì chat chỉ được cứu khi lõi khởi động lại (mở lại chat chỉ xảy ra lúc lõi không còn phiên), nên giữ. Ngưỡng ảnh đo theo độ dài chuỗi base64 (chặt hơn đo theo byte thật) để chắc API nhận. Chưa có lỗi 400 thật để đối chiếu chữ báo lỗi; nhận sai thì vẫn còn đường sửa khi mở lại.

## Kế hoạch

1. [x] Test tái hiện: `repair.test.ts` với transcript có khối chữ rỗng, chữ trắng, ảnh 6 MiB (trong `user` và trong `tool_result`) → đỏ (chưa có `repairTranscript`).
2. [x] `repair.ts`: `findTranscript`, `repairTranscript` theo Thiết kế 1 → test bước 1 xanh, thêm case: file không cần sửa thì không ghi/không backup; file đổi giữa chừng thì không ghi; dòng hỏng JSON giữ nguyên.
3. [x] `index.ts`: sửa khi resume + `history.repaired`; nhận lỗi lịch sử → `history.broken`; thêm 2 sự kiện vào `backends/types.ts` → test trong `claude.test.ts`.
4. [x] `manager.ts`: `history.repaired` → `trace` + audit; `history.broken` → cờ, tin kế mở lại handle bằng resume trước khi gửi → test trong `sessions/historyRepair.test.ts` (mới).
5. [x] Studio: dòng hệ thống `history.repaired` (`App.tsx`, `i18n.ts`) → tsc + vitest Studio.
6. [x] Docs: `docs/adapters/claude-sdk.md` (mục mới), `docs/frontend/chat.md` (dòng hệ thống), `docs/codemap.md` → `pnpm check:docs`.

## Tiêu chí xong

- [x] Test tái hiện: đỏ trước, xanh sau — kiểm: `pnpm --filter @silence/core exec vitest run src/backends/claude/repair.test.ts` → trước: không nạp được `./repair.js`; sau: 5 pass
- [x] Resume phiên Claude có chỗ hỏng → file được sửa, có bản sao lưu, phát `history.repaired` — kiểm: `vitest run src/backends/claude/claude.test.ts` → 30 pass
- [x] Lỗi 400 lịch sử giữa chat → tin kế mở lại phiên bằng resume, Studio nhận `trace` `history_repaired` — kiểm: `vitest run src/sessions/historyRepair.test.ts` → 1 pass; `manager.test.ts`, `switchCli.test.ts`, `reopen.test.ts` → 59 pass
- [x] Typecheck lõi + Studio, vitest Studio xanh — kiểm: `pnpm --filter @silence/core typecheck`, `pnpm --filter @silence/studio exec tsc --noEmit -p .`, `pnpm --filter @silence/studio test` → tsc sạch, Studio 507 pass
- [x] Docs hợp lệ — kiểm: `pnpm check:docs` → OK 30 file
- [ ] Test lõi xanh — kiểm: `ci-ok` của PR
- [ ] (user) Chat Claude có lịch sử hỏng thật mở lại được trên Studio

## Phát sinh

- Studio cho gửi ảnh tới 5 MB **sau giải mã** (`parseImages`: chuỗi base64 ≤ ~6,7 MB), còn API (suy đoán theo chữ báo lỗi) đo theo chuỗi base64 ≤ 5 MB: ảnh 3,75–5 MB có thể bị từ chối ngay lượt gửi. Đề xuất: Studio nén/thu nhỏ ảnh tới khi base64 ≤ 5 MB.

## Nhật ký

### 2026-12-10 · build + verify · Opus
- Quyết định: đóng phiên CLI cũ **trước** khi resume (Windows giữ file thì `rename` hỏng, chat vẫn chết); start lỗi thì giữ cờ để tin sau thử lại.
- Phát hiện: `ClaudeBackend` trong test lõi khác không truyền `claudeDir` nên resume quét `~/.claude/projects` thật (chỉ đọc, id giả không khớp).
- Bước kế: PR, CI, merge.
