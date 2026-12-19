---
id: T-226
title: AI tự đọc thư mục phiên của chính chat (gốc 2, chỉ đọc)
type: feature
status: done
phase: verify
area: [core, docs]
size: M
model: opus
model-build: sonnet
depends: []
branch: feat/T-226-session-folder-read
pr: 354
created: 2026-12-18
updated: 2026-12-19
---

## Ý bạn

- 👤 **Muốn:** Studio truyền cho CLI hai thư mục gốc: repo source code, và thư mục phiên (nhật ký, trao đổi, thảo luận của AI); AI nào nhảy vào chat cũng đọc được đủ nội dung.
- 🤖 **Trả lời:** hướng đúng; lõi đã ghi `chat.jsonl` và gửi kèm phần AI chưa thấy (delta). Chỗ hở: AI đọc `chat.jsonl` (ngoài workspace) bị Risk Engine gắn `FS_OUTSIDE_WS`, hỏi mỗi lần và không nhớ được "luôn cho phép".
- 👤 **Chọn:** ghi thành việc: AI tự đọc thư mục phiên của chính chat; ghi vẫn chặn; chat khác vẫn hỏi; kiểm Codex/agy.
- Nguồn: chat «bạn còn nhớ chat tôi thảo luận với bạn về chỗ chung để chat» (`local_75d27c80-406c-4014-ba80-be935a067c37`) · 2026-12-18

## Mục tiêu

Thư mục phiên (`<coreDataDir>/chats/<chat-id>/`) thành "gốc 2" thật sự: AI của chat đó đọc được mà không bật thẻ hỏi quyền, chỉ lõi ghi. Opus cho design vì đổi luật quyền (`docs/security/`).

## Phạm vi

**Làm:**
- Đọc file trong thư mục phiên của **chính chat đang chạy** → không gắn `FS_OUTSIDE_WS` (đọc an toàn, vẫn hiện trên Studio, ghi audit).
- Ghi/sửa/xoá trong thư mục phiên → vẫn chặn (chỉ lõi ghi; cân nhắc `POLICY_TAMPER` hay mã mới).
- Đọc thư mục phiên của chat khác → giữ như cũ (hỏi).
- Kiểm Codex (`app-server` sandbox) và agy (ACP) có tự chặn đọc ngoài dự án không; nếu có, khai thư mục phiên là thư mục thêm chỉ đọc (Claude: xem có cần `additionalDirectories` không).
- Cập nhật ADR 0007 (Decision 2/3: thư mục phiên = gốc 2, AI chỉ đọc), `docs/security/permissions.md`, `risk-catalog.md`, case `corpus.yaml` (safe + attack: `..`, symlink, chat khác).

**Không làm:** cho AI ghi vào thư mục phiên; bỏ delta (lõi vẫn gửi phần chưa thấy mỗi lượt).

## Đọc trước

- `packages/core/src/risk/classify.ts` → hàm phân loại đường dẫn (~dòng 280–295, `FS_OUTSIDE_WS`)
- `packages/core/policy/default_policy.yaml` → `FS_OUTSIDE_WS` (tier ask), `never_remember`
- `packages/core/src/sessions/delta.ts` → `buildDelta` (gửi kèm đường dẫn `chat.jsonl`)
- `.claude/rules/security-permissions.md` (đổi luật thì chạy toàn bộ test lõi ở máy một lần)
- Claude thêm thư mục: chưa tra → user gõ `/search-claude add-dir additionalDirectories`

## Thiết kế

**Đã chốt:** thư mục của chính chat là "gốc thứ hai", AI chỉ đọc; chỉ lõi ghi.
- `RiskCtx.chatDir` (`risk/classify.ts`), lõi truyền `path.dirname(chats.file(id))` ở `sessions/manager.ts::decideInner`. AI con / reviewer dùng chung `id` nên cũng đọc được.
- **Đọc** miễn `FS_OUTSIDE_WS` chỉ khi: tool `read/glob/grep…` hoặc lệnh trong danh sách đọc có tên (`CHAT_READERS`), **và** đường dẫn nằm trong thư mục chat theo chữ lẫn `realpath`.
- **Ghi / xoá / chuyển** vào thư mục của bất kỳ chat nào (chữ, realpath của thư mục cha gần nhất, hoặc chữ chứa `silence/core/chats`) → `POLICY_TAMPER`. Dùng lại mã có sẵn vì `chat.jsonl` giữ bản ghi `taint`; không thêm mã chặn cứng thứ 5.
- Vá thêm: `argPaths` xét `moveTo`; `resolvePath` nhận `/C:/…` (agy).
**Đã thử, bỏ:**
- Miễn theo mã `read_only_shell` (đề xuất ban đầu) → bỏ: `sort -o`, `uniq in out`, `find -fprint`, `git diff --output=` đều ghi file mà mang mã đọc; chuyển sang danh sách lệnh đọc có tên.
- Miễn cả `cd` → bỏ: `Set-Location <chat>; Set-Content chat.jsonl x` thành "an toàn" vì lõi tính đường dẫn tương đối theo workspace.
- Kiểm riêng từng CLI bằng `additionalDirectories` → không cần: live test cho thấy cả ba CLI đọc được khi lõi cho phép.
Phản biện độc lập (subagent, không thấy kết luận) tìm ra hai ý trên và hai lỗ `moveTo`, `/C:/`.

## Kế hoạch

- [x] `classify.ts`: `chatDir`, `checkPath`, `classifyCommand`, `argPaths` + `moveTo`, `resolvePath` + `/C:/`
- [x] `risk.test.ts` + `corpus.yaml` (an toàn + tấn công)
- [x] `manager.ts` truyền `chatDir`; `manager.test.ts` (cả Ask)
- [x] Live test ba CLI (`backends/chatFolder.live.test.ts`)
- [x] Chữ `POLICY_TAMPER` (policy + nhãn Studio); docs: ADR 0007, permissions, risk-catalog, threat-model

## Tiêu chí xong

- [x] Đọc thư mục của chính chat (tool đọc và lệnh đọc) tự chạy, không thẻ — kiểm: `vitest run src/risk/risk.test.ts` → 29 pass (corpus + test tool)
- [x] Ghi/sửa/xoá/move vào mọi thư mục chat bị chặn cứng `POLICY_TAMPER`, kể cả `$env:LOCALAPPDATA\…` và `/C:/` của agy — kiểm: như trên (Bypass vẫn cho, ghi trong docs)
- [x] Chat khác, `..`, tên tiền tố, junction ra ngoài, `cd` rồi ghi tương đối, lệnh lạ (`tee`, `sort -o`) vẫn hỏi — kiểm: như trên; bản `classify.ts` của `origin/main` làm 2 test đỏ
- [x] Luồng lõi thật: đọc của chính chat không thẻ + audit (cả Ask); chat khác có thẻ; ghi bị từ chối — kiểm: `vitest run src/sessions/manager.test.ts` → 47 pass
- [x] Claude, Codex, agy đọc được file ngoài dự án khi lõi cho phép — kiểm: `SILENCE_LIVE_CHAT_FOLDER=claude,codex,agy vitest run chatFolder.live` → 3 pass (mỗi CLI trả lại đúng mã ngẫu nhiên trong file)
- [x] Docs + Studio — kiểm: `pnpm check:docs` OK; `tsc --noEmit` sạch; `pnpm --filter @silence/studio test` → 655 pass
- [x] Test lõi toàn bộ xanh — kiểm: `pnpm --filter @silence/core test` ở máy → 682 pass, 20 skip; `ci-ok` của PR #354 tick khi merge
- [ ] (user) Trên Studio: nhờ AI "đọc chat.jsonl của chat này" → không bật thẻ hỏi

## Phát sinh

- Nhật ký `<dữ liệu lõi>/sessions/<id>/events.jsonl` và phần còn lại của dữ liệu lõi (vd thư mục agy có `settings.json` `strict`): ghi vào vẫn chỉ "hỏi", chưa chặn cứng.
- Đường dẫn qua biến shell (`$d='C:\…'; Set-Content $d\x`) bị coi như nằm trong workspace: lỗ có sẵn với mọi đường dẫn ngoài.
- Codex gửi `cwd` riêng của lệnh nhưng lõi chấm theo `s.cwd` (suy đoán, chưa kiểm).
- `Copy-Item <thư mục chat>\chat.jsonl x` thành chặn cứng (hệ quả chấp nhận được, ghi ở permissions.md).

## Nhật ký

### 2026-12-19 · xong · Sonnet (kế hoạch: Opus)
- Quyết định: đọc theo danh sách lệnh có tên thay vì theo mã `READ_CMD`; `cd` không được miễn.
- Phát hiện: lịch sử chat cũ không có bản ghi đọc `chat.jsonl`, nên chạy live test thay vì suy từ bằng chứng.
