---
id: T-091
title: Hồ sơ và skill cá nhân nạp qua cơ chế gốc của Claude CLI
type: chore
status: in-progress
phase: verify
area: [core, studio, docs]
size: M
model: opus
model-build: sonnet
depends: []
branch: chore/T-091-cli-native-profile
pr:
created: 2026-11-30
updated: 2026-11-30
---

## Ý bạn

- 👤 **Hỏi:** ghép hồ sơ cá nhân và skill riêng vào prompt có cần không, có tối ưu cho app một người không, có hơn Claude/Cursor không.
- 🤖 **Trả lời:** token thêm không đáng kể (~550 token/lượt); lỗi thật là hồ sơ chỉ có trong 5ilence, gõ `claude` trong terminal thì không có, trái mục tiêu đồng bộ với CLI. Lý do cũ ("không thuộc hãng nào", ADR 0004 dòng 65) hết hiệu lực khi đã chốt chỉ làm với Claude CLI.
- 👤 **Chọn:** "làm theo hướng 1, dùng cơ chế gốc của CLI".
- Nguồn: chat hiện tại · 2026-11-30

## Mục tiêu

Chat trong 5ilence và trong terminal nhận cùng hồ sơ và skill cá nhân, nạp đúng một lần. File vẫn ở `~/.silence` (backup git, vòng bài học sửa ở đó).

## Phạm vi

**Làm:** nối `~/.silence` vào `~/.claude` (CLAUDE.md nhúng, skill nối thư mục); lõi bỏ `systemPrompt.append` và `plugins`; Settings → Hồ sơ báo đã nối hay chưa; docs.
**Không làm:** đổi nội dung hồ sơ; đổi vòng bài học ngoài việc nối skill mới; Engine Rust.

## Đọc trước

- `packages/core/src/sessions/personal.ts` → `loadPersonal` (ghép `systemAppend`, `plugins`)
- `packages/core/src/sessions/manager.ts` → chỗ truyền `systemAppend`/`plugins` (~dòng 324), `profileStatus`, `lessonApply`
- `packages/core/src/backends/claude/index.ts:116-124`
- `apps/studio/src/renderer/components/settings/ProfileSection.tsx` → `ProfileView`
- Docs: ADR 0004 dòng 65 và 90, `docs/adapters/claude-sdk.md` dòng 26, `docs/adapters/protocol.md` dòng 49, `docs/codemap.md` dòng 102 và 135

## Thiết kế

- **Hồ sơ chung:** `~/.claude/CLAUDE.md` có dòng `@~/.silence/profile.md` (import của CLAUDE.md). Lõi đã nạp `settingSources: ['user', …]` nên SDK cũng nhận qua đường này.
- `StartOptions.systemAppend`/`plugins` giữ trong interface backend cho tính năng cộng thêm sau này (ADR 0004 dòng 42), chỉ không dùng cho hồ sơ.
- **Skill:** mỗi `~/.silence/plugin/skills/<tên>` nối bằng junction (Windows, không cần admin) vào `~/.claude/skills/<tên>`. Sửa ở `~/.silence` thấy ngay. Không dùng marketplace cục bộ vì CLI chép plugin vào cache, sửa xong không thấy ngay (suy đoán, chưa kiểm). Skill mất tiền tố `silence:`.
- **Hồ sơ project:** bỏ (chưa project nào có; CLI không có chỗ đặt ngoài repo). Vòng bài học không còn đề xuất sửa nó.
- **Ai nối:** lõi, trước mỗi `session.create` và sau `lesson.apply` (`SessionManager.linkCli`). Chỉ đụng `~/.claude` thật khi home là `~/.silence` thật (`cliDir`), nên test không bao giờ ghi vào cấu hình thật.
- Chặn secret của `loadPersonal` không còn đứng giữa (CLI đọc thẳng file); Settings vẫn báo cảnh báo.

## Câu hỏi mở

- [x] Ai nối → **lõi tự nối** trước mỗi session và sau bài học (user chọn 2026-11-30)
- [x] Hồ sơ project → **bỏ hẳn** (user chọn 2026-11-30)

## Kế hoạch

1. [x] Lõi: hàm nối `~/.silence` → `~/.claude` (thêm dòng import nếu thiếu, tạo junction cho skill chưa nối; không ghi đè thứ đã có cùng tên) — `sessions/personal.ts`; test với thư mục tạm
2. [x] Lõi: bỏ `systemAppend`/`plugins` khỏi `loadPersonal`, `manager.ts`, `StartOptions` (`backends/types.ts`), `claude/index.ts`; `profile.status` thêm trạng thái đã nối — test `manager.test.ts`, `claude.test.ts`
3. [x] Theo câu hỏi mở: gọi hàm nối khi lõi khởi động và sau `lessonApply`; xử lý hồ sơ project
4. [x] Studio: Settings → Hồ sơ hiện đã nối/chưa nối và đường dẫn; sửa chữ i18n — test vitest của `ProfileSection`
5. [x] Máy này: nối thật, kiểm terminal thấy hồ sơ và skill
6. [x] Docs: ADR 0004 (dòng 65, 90), `claude-sdk.md`, `protocol.md`, `codemap.md`, `npm run check:docs`

## Tiêu chí xong

- [x] Lõi không còn truyền `systemPrompt.append` hồ sơ hay `plugins` cá nhân cho SDK — kiểm: `npx vitest run` trong `packages/core` → 175 pass, 3 skip; `tsc --noEmit` sạch
- [x] Hàm nối tạo dòng import và junction, chạy lại không nhân đôi, không đè file sẵn có — kiểm: `sessions/personal.test.ts` (3 test `linkPersonalToCli` + 2 test session) xanh
- [x] Settings → Hồ sơ hiện trạng thái nối — kiểm: `npm test --workspace @silence/studio` → 413 pass; `npx tsc --noEmit -p apps/studio` sạch
- [x] Terminal thấy hồ sơ và 3 skill — kiểm: `claude -p --model haiku` ở thư mục trống → thấy `pr-flow`, `verify`, `windows-shell`, trích đúng quy ước PowerShell, nguồn `@~/.silence/profile.md`
- [x] Docs khớp — kiểm: `npm run check:docs` → OK 27 file
- [ ] (user) Mở chat trong 5ilence, hỏi một quy ước trong hồ sơ, thấy trả lời đúng và Settings → Hồ sơ báo đã nối

## Nhật ký

### 2026-11-30 · plan · Opus
- Phát hiện: chưa có `~/.claude/CLAUDE.md`; `~/.claude/skills/` đã có `learned`, `search-claude`, `synced` (không đụng)
- Bước kế: chờ cổng duyệt

### 2026-11-30 · build+verify · Opus
- Quyết định: junction từng skill thay vì marketplace cục bộ (sửa thấy ngay, không qua cache)
- Phát hiện: `readlink` của junction trả kèm `\` cuối; `samePath` bỏ dấu cuối nên vẫn khớp
- Đã nối thật trên máy: `~/.claude/CLAUDE.md` = `@~/.silence/profile.md`, 3 junction trong `~/.claude/skills/`
