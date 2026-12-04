# 5ilence

Nền tảng lập trình AI (AI-native software development). Monorepo: **Studio** (desktop) + **Engine** (Rust sidecar) + **Agent** (trong Engine). **CLI** là backlog năm 1.

Studio Electron + React/TypeScript (`apps/studio`). Lõi harness Rust (`silence-engine` = Engine): tool loop, MCP, sub-agent, auto-model, audit. Agent dùng **model cloud**.

## Yêu cầu

- Windows 10+, Node 20+, Rust stable (MSVC), Python 3.11 (fixture evals)
- **Claude Code** đã đăng nhập (lệnh `claude`): mọi chat chạy trên lõi TS qua Claude Agent SDK (T-034). Menu model lấy danh sách model Claude báo; không còn nguồn OpenRouter / Claude API hay ô nhập API key.
- Effort (Low → Max) chọn trong menu model của Composer; chưa chọn mức nào thì Claude Code dùng mức mặc định của nó.

## Chạy

```powershell
npm install
npm run studio
```

`npm run studio` tự build Engine trước (`prestudio` → `npm run build:engine`), nên Studio luôn chạy bản Engine khớp code. Đóng Studio trước khi chạy lại, vì Engine đang chạy giữ khóa file `silence-engine.exe` và build sẽ báo "Access is denied".

### Live watch

```powershell
npm run studio:watch
```

- Sửa renderer (React/CSS): HMR như `npm run studio`. Sửa `apps/studio/src/main` hoặc `preload`: không tự nạp, Ctrl+C rồi chạy lại.
- Sửa `crates/**`, `Cargo.toml`/`Cargo.lock`: `scripts/studio-watch.mjs` build lại Engine, xong thì Studio khởi động lại Engine (không đóng cửa sổ). Session đang chạy bị cắt; lượt gửi sau tự tạo session mới, lịch sử chat giữ nguyên. Build lỗi thì Engine cũ vẫn chạy.
- Sửa `config/*.yaml`: chỉ khởi động lại Engine.
- Watch mode chạy bản copy `target/debug/silence-engine.live.exe`, nên cargo ghi đè được exe gốc trong lúc app đang mở.
- Lúc bật, Studio mở ngay bằng Engine build trước, còn cargo kiểm/build lại ở nền với độ ưu tiên thấp (Windows: below normal; nơi khác: `nice`) để không giành CPU của UI. Sau khi pull nhiều thay đổi Rust, lần build đầu vẫn mất vài phút, nhưng giao diện lên trước.

Lệnh tắt `run studio watch` (gõ ở thư mục nào cũng được): thêm dòng sau vào `$PROFILE` (`notepad $PROFILE`):

```powershell
. "<thư mục repo>\scripts\silence.ps1"
```

`run a b c` = `npm run a:b:c` ở gốc repo, ví dụ `run studio`, `run runtime`.

`scripts/cargo-msvc.bat` chạy `cargo` sau khi nạp môi trường MSVC: tìm Visual Studio/Build Tools bằng `vswhere`, rồi `vcvars64` chọn Windows SDK mới nhất. Cần workload "Desktop development with C++" và một Windows SDK đầy đủ (có `ucrt.lib`, `dbghelp.lib`). Trong Developer PowerShell thì dùng `cargo` trực tiếp.

Sidecar TCP `127.0.0.1:0` khi Electron spawn; CLI:

```powershell
cargo run -p silence-engine -- serve --tcp 127.0.0.1:7420
```

Request đầu tiên trên mỗi kết nối phải là `auth.hello {"token": …}`. Chạy tay thì Engine tự sinh token và in ra stderr (`silence-engine rpc token=…`). Muốn tự chọn token thì đặt `SILENCE_RPC_TOKEN` (ít nhất 32 ký tự).

Eval chạy thủ công ở local: `npm run evals` (chọn nguồn bằng `--source claude-cli|claude-api|company-gateway`, bỏ trống thì mỗi task chạy theo model ghim; `npm run evals -- --help`, chi tiết ở `evals/README.md`).

Copy `templates/silence` thành `.silence/` trong repo làm việc để bật skills/hooks.

## Tài liệu

- [docs/README.md](docs/README.md) — mục lục (mục đích + khi nào đọc)
- [AGENTS.md](AGENTS.md) — playbook cho agent khi build repo này
- [docs/frontend/README.md](docs/frontend/README.md) — spec UI chi tiết
- [config/models.yaml](config/models.yaml)
- [evals/v0/manifest.yaml](evals/v0/manifest.yaml)
