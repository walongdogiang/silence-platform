# 5ilence

Nền tảng lập trình AI: một app desktop (**Studio**) điều phối các AI coding qua CLI của chúng (Claude Code, Codex, Antigravity) trong cùng một chat. Mục đích và phạm vi: [docs/PRD.md](docs/PRD.md), [ADR 0007](docs/adr/0007-multi-ai-orchestration.md).

Monorepo TypeScript: Studio Electron + React (`apps/studio`), lõi harness (`packages/core`: Risk Engine, chế độ quyền, nhật ký sự kiện, adapter từng CLI), kiểu protocol dùng chung (`packages/protocol`). Engine Rust cũ đã xoá ở T-035.

## Yêu cầu

- Windows 10+ (macOS/Linux chạy được nhưng ít thử), Node 22.12+ (Electron 45 khai báo; Node 20 vẫn cài được nhưng Electron không hỗ trợ).
- pnpm: repo ghim pnpm 12 ở `packageManager` (`package.json`); pnpm 10 cài sẵn ở máy tự tải và chạy đúng bản ghim, không cần cài lại. Gói có script cài phải có tên trong `allowBuilds` (`pnpm-workspace.yaml`; `true` cho chạy, `false` bỏ qua), không thì `pnpm install` báo lỗi. Gói mới đăng chưa đủ 1 ngày thì pnpm chưa chọn (mặc định chống tấn công chuỗi cung ứng).
- Mọi worktree dùng chung một kho gói (`virtualStoreType: global`): lần cài đầu mất vài phút, worktree sau chỉ vài chục giây. Đừng sửa file trong `node_modules`: mọi worktree đều bị đổi theo.
- Lần đầu `pnpm studio` tải bản chạy Electron (~100 MB): từ Electron 42, `pnpm install` không tự tải nữa.
- **Claude Code** đã đăng nhập (lệnh `claude`): mọi chat chạy trên lõi TS qua Claude Agent SDK. Menu model lấy danh sách model Claude báo.
- Tuỳ chọn: Codex CLI, Antigravity CLI (`agy`) đã đăng nhập, để giao việc review cho chúng (công cụ `delegate`).
- Effort (Low → Max) chọn trong menu model của Composer; chưa chọn mức nào thì Claude Code dùng mức mặc định của nó.

## Chạy

```powershell
pnpm install
pnpm studio
```

`pnpm studio` build `@silence/core` và app điện thoại trước (script `dev` của Studio), nên Studio luôn chạy lõi khớp code. Phần nào không đổi từ lần build trước thì bỏ qua (`apps/studio/scripts/build-if-changed.mjs`), nên mở lại app không phải chờ build.

Sau `git pull` (cả `--rebase`), nếu có `package.json`, `pnpm-lock.yaml` hoặc `pnpm-workspace.yaml` đổi thì hook `.githooks/post-merge` tự chạy `pnpm install`. Báo cài lỗi thì đóng Studio (Windows khoá file đang dùng) rồi chạy lại `pnpm install`. Hook không chạy khi pull bị xung đột phải tự giải, và bỏ qua thư mục chưa có `node_modules`: khi đó tự chạy `pnpm install`.

### Live watch

```powershell
pnpm studio:watch
```

- Sửa renderer (React/CSS): HMR như `pnpm studio`. Sửa `apps/studio/src/main` hoặc `preload`: không tự nạp, Ctrl+C rồi chạy lại.
- Sửa `packages/core/src/**` hoặc `packages/core/policy/**`: `scripts/studio-watch.mjs` đóng Studio, build lại lõi rồi mở lại. Lượt đang chạy bị cắt; mở lại chat thì làm tiếp được.

Lệnh tắt `run studio watch` (gõ ở thư mục nào cũng được): thêm dòng sau vào `$PROFILE` (`notepad $PROFILE`):

```powershell
. "<thư mục repo>\scripts\silence.ps1"
```

`run a b c` = `pnpm a:b:c` ở gốc repo, ví dụ `run studio`, `run sw`.

## Kiểm

```powershell
pnpm --filter @silence/core test
```

```powershell
pnpm --filter @silence/studio test
```

Theo phạm vi file đã sửa: [AGENTS.md](AGENTS.md) → Test theo phạm vi.

## Tài liệu

- [docs/README.md](docs/README.md) — mục lục (mục đích + khi nào đọc)
- [AGENTS.md](AGENTS.md) — playbook cho agent khi build repo này
- [docs/codemap.md](docs/codemap.md) — câu hỏi → file + hàm
- [docs/frontend/README.md](docs/frontend/README.md) — spec UI chi tiết
