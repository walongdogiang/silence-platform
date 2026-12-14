---
id: T-218
title: Nút Open in VS Code trên thẻ báo chặn file
type: feature
status: done
phase: verify
area: [studio, core]
size: M
model: opus
model-build: sonnet
depends: []
branch: feat/T-218-blocked-file-open-vscode
pr: 330
created: 2026-12-14
updated: 2026-12-14
---

## Ý bạn

- 👤 **Muốn:** nút "Open in VS Code" trên thẻ báo chặn file, để tự sửa giúp file agent không được đụng chỉ với một cú bấm
- 👤 **Yêu cầu:** "làm ngay" (2026-12-14)
- Nguồn: chat thêm việc T-218 · 2026-12-14; nguyên tắc sản phẩm: agent viết code, người chỉ sửa file agent không có quyền (nói ở T-217)

## Mục tiêu

Khi agent bị từ chối ghi/sửa một file, chat hiện một dòng báo có nút mở đúng file đó trong VS Code, để user tự sửa mà không phải tìm file. Opus cho design vì đụng hợp đồng protocol ↔ lõi ↔ Studio.

## Phạm vi

**Làm:** sự kiện mới từ lõi khi một lệnh ghi/sửa file bị từ chối; dòng báo trong lượt chat có `VsCodeButton`; spec + test.
**Không làm:** trình soạn file trong Studio; nút cho lệnh shell không gắn với file; mở file nằm ngoài thư mục chat (`main/vscode.ts` vẫn từ chối, xem Thiết kế).

## Đọc trước

- `packages/core/src/sessions/manager.ts` → `decide()` (~2150, chỗ ghi `toolNames` cho lệnh bị từ chối) và `decideInner()` (thứ tự: Stop → luật cấm → Ask/Plan → chặn cứng → hỏi user)
- `packages/protocol/src/index.ts` (`PROTOCOL_VERSION`, `SessionEvent`), `packages/core/src/sessions/manager.ts` → `ClientEvent`, `apps/studio/src/renderer/types.ts` → `SessionEvent` (bản chép)
- `apps/studio/src/renderer/App.tsx` → xử lý `tool_end` (~1072); `components/ChatPane.tsx` → chỗ vẽ `DiffCard` (~1275)
- `components/VsCodeButton.tsx`, `main/vscode.ts` (đường dẫn phải nằm trong thư mục được đưa), `chatFolder.ts` (`chatDir`)
- Spec: `docs/frontend/chat.md` → Card xin quyền ("Sau khi bấm"), Bộ bước; rule `.claude/rules/frontend-shell.md` → "Open in VS Code"

## Bối cảnh

Hiện **không có "thẻ báo chặn file"** nào ở lại trong chat:
- Chặn cứng (vd sửa `.claude/settings.json`, mã `POLICY_TAMPER`) và luật cấm của user: lõi từ chối thẳng, không hiện thẻ; user chỉ biết qua lời agent.
- User bấm Từ chối trên thẻ quyền: thẻ biến mất, log lượt có bước "Denied · <file>", gập vào "Worked for…" khi xong lượt.
Nên "thẻ báo chặn file" là thứ phải làm mới, không chỉ gắn nút.

## Thiết kế

- **a) Lõi báo, Studio hiện dòng báo cố định (khuyến nghị).** Lõi phát `file_blocked { path, reason, by }` khi lệnh ghi/sửa file bị từ chối vì chặn cứng, luật cấm hoặc user từ chối. Studio vẽ một dòng dưới lượt (cùng chỗ `DiffCard`, không bị gập): 🔒 "Agent couldn't edit `.claude/settings.json` · <lý do ngắn>" + nút Open in VS Code. Phủ đủ ba trường hợp, chạy cho mọi CLI vì cổng quyền ở lõi. Tốn: đổi protocol (0.1.27) + lõi + Studio.
- **b) Chỉ Studio.** Gắn nút vào bước "Denied · file" sau khi user bấm Từ chối. Rẻ, nhưng không phủ chặn cứng — đúng ca chính "file agent không được đụng".
- **c) Nút trên thẻ quyền, trước khi quyết.** Hữu ích (user chọn tự sửa thay vì cho agent), nhưng cũng không phủ chặn cứng. Có thể làm sau, thêm vào a.
- **Không phát** khi: Stop, chế độ Ask/Plan (user đã chọn chỉ đọc), thẻ hết hạn, không người trông — không phải "file cấm đụng".
- **File ngoài thư mục chat** (vd `~/.claude/settings.json`): vẫn hiện dòng báo + đường dẫn đầy đủ, không có nút (main từ chối mở file ngoài thư mục — giữ ràng buộc an toàn của T-165).
- Một lượt bị chặn nhiều lần cùng file → một dòng mỗi file.
- **Đã chốt (build):** không nâng `PROTOCOL_VERSION` (T-193, T-213 thêm sự kiện cũng không nâng). Chặn cứng: `reason` = `detail` của mã rủi ro (không phải câu "do not retry" gửi agent), nhưng Studio không hiện vì chữ danh mục rủi ro còn tiếng Việt cũ; chỉ luật cấm hiện dòng lý do.
- **Đã thử, bỏ:** test chặn cứng bằng `.claude/settings.json` — file đó cố ý cho agent sửa (`WRITE_WS`); file bị chặn là `.claude/settings.local.json`.

## Kế hoạch

1. [x] Protocol: `file_blocked { path, reason, by }` + `FileBlockedBy` trong `packages/protocol`, chép sang `ClientEvent` (lõi) và `types.ts` (Studio).
2. [x] Lõi: `manager.ts → fileBlocked()` gọi ở 3 chỗ trong `decideInner` (luật cấm, chặn cứng, user từ chối); 4 test mới trong `manager.test.ts`.
3. [x] Studio: dòng `blocked_file` (`models.ts`), `App.tsx` nhận sự kiện, `ChatPane` gom theo lượt, `BlockedFileCard.tsx` + `blockedFiles.ts` (+ test), chữ trong `i18n.ts`, CSS.
4. [x] E2E: kịch bản AI giả `locked-file` (`fakeClaude.ts` + test), `e2e/blocked-file.spec.ts`.
5. [x] Docs: `chat.md` → Dòng báo chặn file, `adapters/protocol.md`, `codemap.md`, `testing-e2e.md`, rule `frontend-shell.md`.

## Tiêu chí xong

- [x] Lõi phát `file_blocked` cho chặn cứng, luật cấm, user từ chối; không phát ở Ask — kiểm: `pnpm --filter @silence/core exec vitest run src/sessions/manager.test.ts` → 45 pass (4 test mới); `src/testing/fakeClaude.test.ts` → 6 pass
- [x] Typecheck lõi + Studio xanh — kiểm: `pnpm --filter @silence/core typecheck`, `pnpm --filter @silence/studio exec tsc --noEmit -p .` → không lỗi
- [x] vitest Studio xanh — kiểm: `pnpm --filter @silence/studio test` → 608 pass
- [x] Dòng báo hiện sau khi lượt xong, đúng file — kiểm: `playwright test --project=fake e2e/blocked-file.spec.ts e2e/approval.spec.ts` → 2 pass; ảnh chụp xem bằng mắt: dòng báo + nút VS Code đúng chỗ. Cả bộ e2e để CI chạy (job `studio-e2e`)
- [x] Docs/rule hợp lệ — kiểm: `pnpm check:docs` → OK 31 file, `pnpm check:rules` → OK 6 rule
- [x] Test lõi xanh — kiểm: `ci-ok` của PR #330 xanh (job `studio` core + tsc + vitest, `studio-e2e` cả bộ)
- [x] (user) Trên Studio thật: nhờ agent sửa `.claude/settings.local.json`, bấm nút → VS Code mở đúng file — user nhờ agent kiểm thay: `playwright test --project=fake e2e/vscode.spec.ts` → 3 pass (bản build thật, VS Code giả nhận đúng đường dẫn file)

## Phát sinh

- Nút "Open in VS Code" ngay trên thẻ xin quyền, trước khi quyết (phương án c ở cổng).
- Điện thoại bỏ qua `file_blocked`; chưa hiện gì ở đó.
- Lời giải thích mã rủi ro (`detail`) còn tiếng Việt cũ, nhắc Engine, và đang hiện trên thẻ xin quyền: thuộc T-207.

## Nhật ký

### 2026-12-14 · design → plan · Opus
- Phát hiện: chặn cứng và luật cấm không hiện thẻ nào; bước "Denied" gập khi xong lượt → phải có dòng báo mới, không chỉ gắn nút

### 2026-12-14 · build → verify · Opus
- User duyệt phương án a. Bước 1–5 xong, kiểm ở máy xanh
- Đã thử, bỏ: thay chữ bằng `Get-Content -Raw`/`Set-Content` làm hỏng mã hoá `manager.test.ts` (test T-110 đỏ giả) → khôi phục, sửa bằng công cụ sửa file
- Bước kế: PR, chờ `ci-ok`, đóng việc, merge

