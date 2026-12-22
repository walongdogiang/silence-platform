---
description: Mô hình đe doạ cho local agent trên Windows — tài sản, trust boundary, các mối đe doạ và biện pháp giảm thiểu.
type: spec
code:
  - packages/core/src/risk/classify.ts
  - packages/core/src/permissions/modes.ts
  - packages/core/src/store/redact.ts
  - packages/core/src/store/redactPem.ts
  - packages/core/src/worktrees/commitMessage.ts
  - apps/studio/src/preload/index.ts
---
# Threat model — Windows local agent

Cập nhật T-035: Engine Rust đã xoá, nên bỏ các mục chỉ đúng với nó (xác thực RPC TCP, API key, nguồn Claude API, cầu MCP của Claude CLI, `proc_*`/`browser_*`, sandbox, Job Object). Lệnh do CLI của hãng (Claude, Codex, agy) tự chạy sau khi lõi duyệt qua `decide`. Việc bảo mật cố ý chưa làm: [security/backlog.md](security/backlog.md).

## Assets

- Source code workspace
- Secrets in `.env`, credential files, clipboard (out of scope v1)
- Phiên đăng nhập của từng CLI (Claude, Codex, agy) — do CLI giữ, lõi không đọc
- MCP server processes
- Audit logs (may contain code snippets)

## Trust boundary

Electron renderer is untrusted. Preload exposes a narrow RPC. The TS core (`packages/core`, Electron `utilityProcess`, MessagePort — no network port) is trusted and decides every tool call; the vendor CLIs run the calls it allows. Model is untrusted: tool calls are attacker-controlled.

## Threats and mitigations

- **Prompt injection → RCE:** Risk Engine (bộ phân loại lệnh của lõi TS) phân tầng mọi tool call mà CLI gửi về lõi ([security/permissions.md](security/permissions.md)). **Chặn cứng** (từ chối, trừ Bypass): xoá hệ thống, phá đĩa, sửa file quyền, gửi secrets ra ngoài. **Tầng đỏ** (tải-về-rồi-chạy, lệnh mã hoá, push lên nhánh mặc định, `--no-verify`): hỏi mỗi lần, không có "Luôn cho phép". **Hỏi kèm giải thích:** mạng, cài package, git huỷ thay đổi, xoá file hay đụng đường dẫn ngoài workspace, đọc secrets, lệnh không parse được. Chat đã nhận nội dung từ ngoài (taint: kết quả MCP, tìm web, lệnh `curl`…) thì lệnh shell tầng thấp cũng phải hỏi, và taint giữ cho cả chat. Model không hạ được tầng; luật của repo chỉ thêm ask/deny; luật allow theo mẫu lệnh không bao giờ phủ lệnh đỏ hay mã `never_remember`. Bảng mã: [security/risk-catalog.md](security/risk-catalog.md).
- **Lõi lộ ra mạng:** lõi nói với Studio qua MessagePort, không mở cổng. Điều khiển từ xa (T-014, [adapters/protocol.md](adapters/protocol.md) → Kênh WebSocket) tắt mặc định; bật thì chỉ nghe `127.0.0.1:47615`, không bind LAN. Bắt tay phải có token 32 byte (subprotocol, so sha256 hằng thời gian; không qua query string để khỏi lọt lịch sử/log); lõi chỉ lưu hash. Client từ xa chỉ gọi được danh sách method cho phép: không duyệt quyền, không đổi chế độ quyền, không terminal, không đọc file (`fs.*` nhận `workspace` do client tự khai nên sẽ đọc được `~/.ssh`), không tạo chat mới (chat chỉ client từ xa xem thì Studio không thấy bước nào), không chạy Bypass (kể cả Bypass bật giữa lượt). Còn hở: tiến trình cùng user ghi được `remote.json` (bật kênh, thay hash bằng token của nó) → sau khi lõi khởi động lại nó gửi được prompt vào chat đang chạy — vẫn qua Risk Engine, Studio thấy, audit ghi `remote`; duyệt từ xa (T-016) phải dùng xác nhận không suy ra được từ file. Khi 5ilence không nghe cổng 47615, tiến trình khác chiếm được cổng đó và `tailscale serve` sẽ đưa token của điện thoại cho nó (đổi token sau khi nghi ngờ). Điện thoại nhận như Studio: `input` thô của tool và thẻ quyền trong sự kiện trực tiếp (chưa che bí mật; lịch sử `session.history` thì đã che khi ghi `chat.jsonl`); `core.info` từ xa chỉ trả `version`. Cùng cổng phát app điện thoại không cần token (không chứa bí mật, repo public); chỉ file trong danh sách lập sẵn, không ghép đường dẫn từ request. Token nằm trong `localStorage` của origin `tailscale serve`: tiến trình chiếm cổng 47615 khi 5ilence tắt phát được trang giả đọc token đó — cùng mức hở đã ghi ở trên (điện thoại vẫn gửi token cho nó khi nối).
- **Kênh công cụ lõi cho agy (T-152.5):** agy chỉ gọi MCP do nó tự chạy, nên lõi mở cho mỗi phiên agy một named pipe (Windows, tên ngẫu nhiên) hoặc Unix socket (thư mục tạm 0700) — không cổng mạng — mà cầu nối MCP stdio do agy chạy nối vào. Mỗi kết nối phải có token 32 byte (so hằng thời gian), sai thì đóng. Kể cả có token, lõi chỉ chạy lệnh đã qua `decide` lúc agy xin phép, đúng tham số, mỗi lần duyệt một lần ([adapters/agy-acp.md](adapters/agy-acp.md) → Công cụ của lõi). Tên máy chủ MCP băm từ mã chat để MCP do repo khai (`.agents/plugins/`) không giả được công cụ lõi. Còn hở: tiến trình cùng user đọc được env của cầu nối (lấy token) nhưng vẫn không có vé.
- **Secret leak lên model:** lõi chỉ che ở chỗ chính nó ghép prompt từ file hay lệnh, không che mọi thứ. Diff để viết commit message khi gộp worktree (`worktrees/commitMessage.ts`): bỏ file có tên đáng ngờ (`.env`, `*.pem`, `*.key`…), che khối private key PEM trên cả diff trước khi cắt ngắn (`store/redactPem.ts`), rồi bỏ từng dòng khớp mẫu (`key=…`, token, password, `sk-…`, GitHub, AWS). Output của bước verify: che như log trước khi gửi lại cho agent. Profile cá nhân có dòng khớp mẫu thì không được nối vào Claude CLI. Còn hở: tin user gõ, lượt chat gửi kèm bài học và file do CLI tự đọc thì gửi nguyên; diff chỉ sửa vài dòng giữa khoá, không có dòng `BEGIN` / `END` bên cạnh, thì không nhận ra; các dạng khoá chưa che ở dòng **Private key PEM trong log** cũng hở ở đây.
- **Log session chứa nội dung file/lệnh:** `sessions/<id>/events.jsonl` nằm trong data_dir của user, redact từng chuỗi trước khi ghi (`store/redact.ts`: `key=…`, `Bearer …`, khoá `sk-…` kể cả dạng có gạch như `sk-ant-api03-…`, token GitHub, AWS access key id, khối private key PEM — xem dòng dưới); id session phải là UUID (chặn `../`); không bind mạng, không tự upload.
- **Private key PEM trong log** (`store/redactPem.ts`, chạy trước các mẫu khác; áp cho `chat.jsonl`, `events.jsonl`, `audit.jsonl`, output của bước verify): che cả khối `BEGIN … PRIVATE KEY` (mọi nhãn: PKCS#8, RSA, EC, OPENSSH, ENCRYPTED, PGP), kể cả khi bị cắt mất dòng `END` hoặc `BEGIN`, xuống dòng thật hay viết `\n` trong JSON, có số dòng / dấu diff / ngoặc kép ở đầu dòng. Public key, certificate và chỗ chỉ nhắc tới dòng `BEGIN` thì để nguyên; không phân biệt được thì che. Còn hở: đoạn giữa của khoá không có cả `BEGIN` lẫn `END`; khoá bị chia ra nhiều chuỗi hay nhiều bản ghi; mẩu ngắn ở mép bị cắt (thường dưới 20 ký tự); PEM mã hoá thêm một lớp (base64 trong Kubernetes Secret, URL-encode); PuTTY `.ppk`; log ghi trước T-275 không được che lại.
- **MCP độc:** không auto-trust; user bật từng server; timeout + stdout cap.
- **Path escape:** canonicalize + phải nằm trong workspace roots (trừ khi user allow). Shell: đường dẫn trong tham số lệnh ngoài workspace → hỏi (`FS_OUTSIDE_WS`); xoá đệ quy ngoài workspace → chặn (`FS_DELETE_SYSTEM`).
- **Agent tự nới quyền:** ghi `.silence/permissions.json` / `.silence/policy.yaml` bằng tool hoặc shell bị chặn (`POLICY_TAMPER`); chỉ lõi ghi khi user bấm "nhớ". Cùng mã chặn ghi vào thư mục chat (`chat.jsonl` giữ cờ taint của chat, T-226).
- **Ảnh (user dán, `view_image`, `fs.read_image`):** chỉ PNG/JPEG/GIF/WebP (SVG chỉ để xem trước ở UI), tối đa 5 MB, cùng jail workspace với `read`. Ảnh đi tới model như nội dung hội thoại: chữ trong ảnh có thể là prompt injection, nên mọi tool ghi vẫn qua `ask` + diff. Base64 ảnh không qua `redact` (secret trong ảnh chụp màn hình vẫn tới provider — user tự chịu khi dán). Renderer chặn ảnh từ xa trong Markdown (kênh rò rỉ), chỉ hiện ảnh workspace qua lõi; SVG chỉ render trong `<img>` (không chạy script).
- **Pane Xem trước (Studio):** trang localhost user tự mở chạy trong `WebContentsView` riêng: `sandbox`, `contextIsolation`, không preload (không có `window.silence`), session `preview` trong RAM (không `persist:`, không chung cookie với UI, mất khi đóng app). Main kiểm lại mọi URL (`isLoopbackUrl`: chỉ http(s) tới `localhost` / `127.0.0.1` / `[::1]`, không user:pass); điều hướng, redirect, `window.open` ra host khác bị chặn trong pane, http(s) thì mở trình duyệt ngoài, scheme khác bị bỏ. Mọi xin quyền (camera, mic, vị trí, thông báo…) bị từ chối, tải file bị huỷ. Còn hở: trang loopback (dev server của user) gửi được request tới cổng loopback khác như mọi trình duyệt; lõi TS nói với Studio qua MessagePort; cổng WebSocket của lõi (khi user bật điều khiển từ xa) đòi token ở bắt tay, nên trang không gọi được.

- **Bypass permissions:** chỉ user tự bật bằng công tắc trong Settings (cấu hình repo không bật được); mọi bước vẫn hiển thị và ghi audit. Mặc định là **Auto**; chặn cứng (`FS_DELETE_SYSTEM`, `DISK_DESTROY`, `POLICY_TAMPER`, `SECRET_EXFIL`) áp ở Manual / Accept edits / Auto ([security/permissions.md](security/permissions.md)).

Control plane / SSO không nằm trong MVP local — không mở attack surface mạng năm 1.
