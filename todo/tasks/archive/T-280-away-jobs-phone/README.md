---
id: T-280
title: Chạy việc khi user vắng mặt (sandbox Rust) và điều khiển từ điện thoại
type: feature
status: done
area: [native, core, protocol, studio, remote, docs]
size: L
model: opus
effort: xhigh
depends: []
created: 2026-12-23
updated: 2026-12-30
---

## Ý bạn

- 👤 **Muốn:** không ngồi trông nữa; app tự chạy khi vắng mặt mà vẫn làm tốt, "tránh rủi ro hoặc có thể phục hồi rủi ro khi làm hỏng"; sau này làm việc và theo dõi agent qua điện thoại.
- 🤖 **Đề xuất:** chạy trong container Docker (theo ADR 0004 điểm 8).
- 👤 **Bác:** phụ thuộc Docker, nặng máy; muốn sandbox riêng của app.
- 🤖 **Trả lời:** đồng ý; Docker chỉ còn là đường lui. Rust cho sandbox, TypeScript cho phần còn lại.
- 👤 **Chọn:** chốt Rust + TypeScript, viết thiết kế chung, phản biện độc lập tối đa 3 vòng.
- 👤 **Muốn** (2026-12-23, ở cổng duyệt T-280.9): vắng mặt nhưng cầm điện thoại thì nhận thông báo đẩy khi agent cần báo hay cần duyệt, và mở điện thoại xem agent làm tới đâu.
- Nguồn: chat so sánh ShanFlow · 2026-12-23

## Mục tiêu

User giao một việc (ở Studio hoặc điện thoại) rồi đi. AI tự làm tới khi đạt tiêu chí, hết ngân sách hoặc bí. Mọi thứ AI chạy nằm trong một vùng riêng; kết quả là một nhánh chờ duyệt, bỏ đi thì repo chính như chưa có gì xảy ra. Rủi ro còn lại ghi ở mục 10, không giấu.

## Phạm vi

**Làm:** sandbox Windows cho cả tiến trình CLI; loại phiên mới "việc vắng mặt"; câu hỏi và duyệt đẩy code; giao, xem, dừng, duyệt việc từ điện thoại; thông báo; chạy tiếp sau khi quota hồi hoặc máy khởi động lại.

**Không làm (đợt đầu):** tự merge vào `main`; chạy chat thường trong sandbox; macOS/Linux; nhiều việc cùng lúc; `delegate`, review chéo, trình duyệt của agent trong việc vắng mặt; dự án không dùng git; máy chủ trung gian; lịch (T-010), theo dõi PR (T-009).

## Thiết kế chung

### 1. Một bức tường cho cả CLI
Cả cây tiến trình của CLI chạy dưới tài khoản Windows ẩn `silence-sbx`, không chỉ câu lệnh shell: CLI tự sửa file và tự chạy lệnh. Lõi gọi `silence-sandbox.exe` (Rust, `native/sandbox/`) ở đúng chỗ đang spawn CLI (`codex/index.ts::defaultSpawn`, `agy/index.ts::defaultSpawn`, `spawnClaudeCodeProcess` của Agent SDK); stdio đi xuyên qua.
- Lấy lại từ `git show c8cba37^:crates/sandbox/`: tài khoản, token deny-only, tường lửa, proxy, Job Object.
- Viết mới: tiến trình sống lâu với stdio hai chiều, lọc loopback, chặn đọc, và **cách ly màn hình**: `CreateProcessWithLogonW` đưa logon SID của user vào token, nên window station riêng thôi là chưa đủ (mở lại được `WinSta0`). Cần cả hai: logon SID thành deny-only và station riêng (tên NULL, cấp quyền cho chính `silence-sbx`). **Không** đặt giới hạn UI cho Job: Chromium (Electron, Playwright) chết vì nó, còn clipboard hai bên vẫn tách riêng khi không có nó (đã thử đọc và ghi).
- **Runner không được là đường thoát.** Không tiến trình nào của `silence-sbx` còn token chưa hạ mà tiến trình con mở được: khoá quyền trên tiến trình và token của runner (cả `OWNER RIGHTS`) trước khi chạy CLI, hoặc runner hạ token xong thì thoát. Áp dụng cho cả runner ngắn chạy git và bundle. Không khoá thì tiến trình con mượn token runner và mở lại được `WinSta0` (đã thử).
- Bỏ logon SID làm Git Bash và named mutex hỏng (thiếu quyền ở `\Sessions\<n>\BaseNamedObjects`). Đã thử, chạy được: launcher (không cần quyền quản trị) cấp quyền tạo đối tượng ở đó cho `silence-sbx` trước mỗi lần chạy; Windows quên quyền này khi đăng xuất. Ống stdin/stdout cũng phải do launcher tạo và cấp quyền cho tài khoản ẩn, vì Git Bash mở lại chúng. Quyền trên station phải đặt lại **sau** khi tạo.
- Launcher chết (kể cả bị tắt ngang) thì runner dừng CLI: runner chỉ có quyền chờ trên tiến trình launcher.
- Kết thúc hay dừng việc: runner diệt **mọi** tiến trình của `silence-sbx`, không chỉ cây con (tiến trình tạo qua WMI nằm ngoài cây).
- **Codex:** phiên vắng mặt gửi `sandboxPolicy: { type: "externalSandbox" }`, để nó không dựng sandbox lồng bên trong (lồng nhau tắt mạng, và từng treo, T-145).

### 2. Chặn đọc và ghi ngoài vùng
Token cũ vẫn đọc được mọi chỗ nhóm `Users` đọc được, tức gần như cả ổ D:. Lúc cài, đặt quyền **cấm đọc và ghi, có thừa kế** cho `silence-sbx` ở: gốc mỗi ổ ngoài ổ hệ thống (thư mục tạo sau cũng dính); mọi thư mục gốc của C: trừ `Windows`, `Program Files*`, `ProgramData`, `Users`. Cấp đọc riêng cho công cụ nằm trong vùng cấm (Git ở `D:\Git-work\Git`). Đây cũng là lớp **duy nhất** chặn được chia sẻ file trong máy: qua `\\localhost\D$`, máy chủ file dùng đủ nhóm của tài khoản nên token đã hạ không còn tác dụng, và quyền cấm đăng nhập mạng không chặn được (đã thử). Vì vậy lệnh cấm phải ghi đích danh tài khoản và gồm cả gốc `C:\`.
Vùng sandbox (clone, nhà, tmp) nằm ở `%ProgramData%\silence-sbx` và ngắt thừa kế; không đặt dưới thư mục bị cấm, vì Node cần đọc thư mục cha.
Ổ D: có 951 nghìn mục (không phải 5,7 triệu như lần đếm đầu): khoá lần đầu 16 phút, mở 3 phút (đo ở .2, ổ cứng cơ). Bộ cài hiện tiến độ, ngắt giữa chừng thì chạy lại được, chỉ ghi "đã cài" khi đặt xong; tự kiểm trước mỗi việc thử đọc vài thư mục thật ở D: và thư mục gốc mới của C:.
Bộ cài tự đi từng file và đặt mục cấm lên trước ở chỗ có quyền đặt riêng (lệnh cấm thừa kế không thắng được chúng); không dùng cách lan quyền của Windows. Gỡ cài đặt phải trả lại hết.

### 3. Công cụ trong sandbox
`claude`, `codex`, `agy`, `pnpm` nằm trong hồ sơ user nên tài khoản ẩn không thấy. Lõi chép bản đang dùng vào `%ProgramData%\silence-sbx\tools` (sandbox chỉ đọc), ghi phiên bản; trước mỗi việc so phiên bản và chép lại nếu lệch (làm ở .3; `install` chỉ báo thiếu). Mỗi adapter nhận thư mục dữ liệu riêng trong nhà sandbox, không trỏ `~/.claude`, `~/.codex` hay `--gemini-dir` của user. Codex phải có `CODEX_HOME` trong nhà sandbox: nó bỏ qua `USERPROFILE` và tự dùng `C:\Users\silence-sbx\.codex`. agy cần `AGY_CLI_FORCE_FILE_TOKEN_STORAGE=true`, đặt **sau** bước lọc biến môi trường.

### 4. Mã nguồn vào và ra
**Luật chung:** tài khoản thật không đọc, ghi, xoá hay chạy gì theo đường dẫn trong vùng sandbox. AI đổi được một thư mục thành junction, khi đó lõi ghi "vào sandbox" là ghi đè file thật của user. Mọi thao tác trong vùng đi qua `silence-sandbox.exe` chạy dưới `silence-sbx`; dữ liệu qua lại bằng stdin/stdout.
- **Vào:** lõi đóng `git bundle` của HEAD (không cần ref tạm trong repo), sandbox `git init` rồi fetch từ nó (`git clone` từ bundle chỉ lấy nhánh). Không `git clone` thẳng từ đường dẫn (cùng ổ thì hardlink object của repo chính) và không dùng worktree (chung `.git`). File chưa commit và file git bỏ qua (`.env`) không vào; Studio báo số file chưa commit trước khi giao.
- **Trong lúc chạy:** việc vắng mặt có **bộ chạy riêng** (`packages/core/src/jobs/`), không đi qua `SessionManager`; tên dự án, luật, cấu hình đọc từ repo chính. Không snapshot, rewind, worktree, công cụ lõi, review tự động. Lấy file ra khi AI báo xong và khi việc kết thúc; sandbox chỉ được dọn sau đó.
- **Ra:** bundle một commit đi ra bằng stdout → kho trung gian của lõi (đúng một refspec, `--no-tags`, `fsckObjects`, cha phải là commit gốc) → **một** commit mới (`commit-tree`) → repo chính fetch nó vào `refs/silence/jobs/<id>`, lần ghi duy nhất vào repo chính. Không checkout, không hook, không tag, không lịch sử commit của AI.

### 5. Đăng nhập và nhà của sandbox
Mỗi CLI đăng nhập một lần **bên trong** sandbox, do chính CLI giữ; lõi không đọc, chép hay cất. Sau mỗi việc xoá sạch nhà sandbox, chỉ giữ file đăng nhập theo danh sách (chỉ nhận file thường, không nhận liên kết); cấu hình CLI và git được ghi lại trước mỗi việc. Nút **Đăng xuất sandbox** xoá cả nhà và Credential Manager của `silence-sbx`.
**Không để gì sống sang việc sau.** Hồ sơ Windows thật của `silence-sbx` (HKCU, `C:\Users\silence-sbx`) cũng ghi được; ví dụ khoá `AutoRun` của `cmd.exe` sẽ chạy ở việc kế. CLI chạy **không nạp hồ sơ** (đã thử với cả ba): khi đó HKCU không ghi được. Thư mục hồ sơ vẫn ghi được nên dọn cùng nhà.
**Một việc một lúc:** việc đang **Cần bạn** vẫn giữ chỗ (nhà của nó chứa hội thoại để làm tiếp); việc mới xếp hàng và báo rõ đang chờ việc nào.

### 6. Mạng
Tường lửa chặn mọi kết nối của `silence-sbx` ra ngoài máy **và từ máy khác vào** (dev server nghe `0.0.0.0` không được lộ ra Wi-Fi), kể cả đường đi nhờ dịch vụ hệ thống (.1 đã thử: BITS, WMI, tạo tác vụ bị từ chối; WebDAV không khởi động; SMB do System gửi hộ nên phải chặn cổng 445, 139 ra internet cho **cả máy**). Proxy của lõi ở **một cổng cố định dưới 49152** là đường ra duy nhất, mật khẩu theo việc:
- `CONNECT` chỉ tới máy chủ ghi **đích danh** của hãng AI đang chạy (không dùng `*.googleapis.com`) và tên miền user đã cho riêng dự án đó trong Studio. Proxy đọc SNI trong gói TLS đầu tiên, từ chối khi thiếu hoặc khác tên trong `CONNECT`: không có bước này thì qua máy chủ của OpenAI, Google vẫn tới được trang khác cùng hạ tầng (đã thử: `discord.com`, `script.google.com`).
- npm qua **registry nội bộ chỉ GET**: cấu hình `registry` trỏ về proxy, proxy viết lại `dist.tarball` (không thì lockfile bị thêm địa chỉ). Electron và bản phát hành GitHub qua mirror cùng kiểu, proxy tự theo chuyển hướng. Kho khác (PyPI, crates.io, NuGet) thêm khi có dự án dùng. Không có đường publish.
- Kho gói đã tải giữ ở phía proxy, ngoài tường: nhà bị xoá sau mỗi việc nên không có kho này thì mỗi việc cài lại từ đầu (đo: 4 phút 40 giây so với 24 giây).
- Loopback (gồm cả địa chỉ LAN của chính máy, vì Windows coi đó là loopback): bộ lọc WFP theo tài khoản chỉ mở cổng proxy và dải 49152–65535, để test tự mở server cổng ngẫu nhiên vẫn chạy. Cổng thấp (lõi 47615, dev server, DB của user) bị chặn; dự án test cần cổng cố định thì chưa hỗ trợ.

### 7. Quyền trong việc vắng mặt
Hàm riêng `decideAway` (không nằm trong `decideInner`). "Trong tường" = clone + nhà + tmp của việc (đọc ghi) và công cụ + skill (chỉ đọc); CLI đọc ghi file tạm và output dài ở đó, nên không tính là ngoài workspace.

| Loại lệnh | Xử lý |
| --- | --- |
| Chặn cứng, luật deny của user | từ chối |
| MCP, `git push`, publish, đường dẫn ngoài tường, đọc file bí mật | từ chối kèm lý do, ghi vào kết quả |
| Còn lại, kể cả lệnh lạ, cài gói, xoá, đọc biến môi trường | tự chạy |

Danh sách `away_deny` nằm trong `default_policy.yaml`; test bắt buộc mọi mã rủi ro phải thuộc đúng một hàng. Tự kiểm trượt → không chạy việc, không lùi về chạy ngoài sandbox.

### 8. Thế nào là xong
- Lúc giao, việc có mục tiêu và 1–5 **tiêu chí xong** (AI đề xuất từ yêu cầu, user sửa hoặc đồng ý).
- Cuối mỗi lượt AI trả khối JSON `{ state: done | continue | stuck, criteria: [...], question? }`. Thiếu khối → nhắc đúng định dạng một lần, vẫn thiếu → **Cần bạn**. `continue` → lõi gửi "làm tiếp", tối đa 10 lần rồi **Cần bạn**. `stuck` (kèm câu hỏi) → dừng, **Cần bạn**; user trả lời thì chạy tiếp. AI không hỏi giữa lượt.
- `done` → lõi chạy kiểm chứng trong sandbox; đỏ thì trả lại cho AI sửa, tối đa 2 vòng (`MAX_FIX_ROUNDS`). Lệnh kiểm lấy từ **commit gốc** hoặc bản của user ở `~/.silence/projects/<repo gốc>/`, không lấy từ clone AI đang sửa; file đổi = diff với commit gốc. Không có lệnh kiểm → kết quả ghi **Chưa kiểm**.
- Màn kết quả ở Studio và điện thoại dùng chung bảng diff nhẹ (`DiffTable`, T-281), không dùng Monaco.
- Màn kết quả nêu rõ khi AI có sửa file test, script test hoặc cấu hình kiểm.
- AI vẫn phải biết luật của dự án: clone thừa hưởng lần duyệt cấu hình của repo gốc khi mã băm trùng (chưa duyệt → không giao được, nhắc duyệt ở Studio). Nội dung `~/.silence/profile.md` gửi qua `systemAppend`; skill cá nhân chép chỉ đọc vào vùng công cụ.

### 9. Ngân sách và phục hồi
- Mặc định 4 giờ **AI chạy thật** (không tính lúc chờ), chờ quota tối đa 8 giờ rồi chuyển **Cần bạn**, đĩa 20 GB. CLI không báo giờ hồi (agy) thì thử lại mỗi giờ. Giữ máy thức suốt việc, kể cả lúc chờ quota.
- Máy hoặc lõi khởi động lại: việc thành `interrupted`, tự làm tiếp một lần; lần sau chờ user. Tuỳ chọn **Mở cùng Windows** (Windows Update khởi động lại ban đêm thì vẫn cần user đăng nhập Windows).
- Hết hạn đăng nhập giữa việc (`auth_required`) → **Cần bạn**, đăng nhập lại ở Studio rồi làm tiếp.
- Bỏ việc: diệt tiến trình của `silence-sbx`, xoá clone, nhà, ref. Giữ việc đã xong 14 ngày.

### 10. Chờ bạn duyệt, đẩy lên GitHub
Chỉ hai loại: trả lời câu hỏi của AI, và cho đẩy nhánh + mở PR **nháp**.
Lõi push commit đã gộp từ repo chính sau khi quét bí mật trong commit đó. **Commit chưa push:** hỏi GitHub (`git ls-remote` và API so sánh commit), không theo `refs/remotes/origin`; có commit của user chưa ở GitHub thì chỉ duyệt được ở Studio, liệt kê và quét bí mật tất cả. Quá 300 file cũng chỉ duyệt ở Studio (T-280.14). Đụng file tự chạy thì chỉ duyệt được ở Studio, so không phân biệt hoa thường: `.github/`, `.githooks/`, `scripts/`, `.claude/`, `.codex/`, `.agents/`, `.vscode/`, `.silence/`, `.mcp.json`, `CLAUDE.md`, `AGENTS.md`, phần `scripts`/`pnpm` của `package.json`, `pnpm-workspace.yaml`, `.npmrc`, `.gitattributes`. Màn kết quả cũng cảnh báo các file này trước khi user gộp ở máy: gộp xong thì code chạy bằng tài khoản thật.

**Rủi ro còn lại, chấp nhận:** DNS và URL của lệnh GET vẫn rò được lượng dữ liệu nhỏ; máy chủ hãng AI vẫn là đường gửi ra: mã độc có thể gửi mã của **dự án đang giao** và đăng nhập AI trong sandbox vào tài khoản của kẻ khác ở cùng hãng; dịch vụ của user nghe ở cổng ≥ 49152 gọi được; phần còn đọc được ở `Program Files`, `ProgramData`; chia sẻ file tới máy khác **trong mạng nhà** (luật 445/139 chỉ chặn ra internet); lỗ hổng leo quyền của Windows; ai có token ghép máy vẫn nhắn được vào chat thường đang mở ở Studio (có từ T-014, không qua PIN hay sandbox).

### 11. Điện thoại
- Điện thoại **chỉ mở được việc trong sandbox**, ở dự án user đã bật "cho phép giao từ điện thoại". Không mở chat thường, không Bypass. Studio có công tắc tắt riêng quyền nhắn chat thường từ điện thoại, mặc định bật (user chọn 2026-12-24; trước đó: mặc định tắt khi bật việc vắng mặt).
- RPC từ xa: `job.list`, `job.get`, `job.diff` (đã che bí mật), `job.stop` xong ở .10; `job.projects`, `job.check`, `job.start`, `job.resume` xong ở .7; `job.push_check`, `job.push` kèm PIN xong ở .14.
- Đẩy lên GitHub cần mã PIN mỗi lần: đặt ở Studio, lõi giữ hash scrypt, sai 5 lần thì khoá tới khi đặt PIN mới ở Studio. Token ghép máy không đủ để duyệt.
- Thông báo: Web Push gửi từ lõi, nội dung chỉ "xong / cần bạn / lỗi" (xong ở .10; cài đặt và hành vi: `docs/frontend/phone.md`).
- Duyệt thẻ quyền của **chat thường** từ điện thoại vẫn là T-016, làm sau.

### 12. Đường lui
Con .1 là cổng đi tiếp hay dừng. CLI nào trượt thì dừng lại báo user chọn: chỉ dùng CLI đạt, hoặc Docker cho CLI trượt.

### Quan hệ với việc khác
Thay T-011 (container), gộp T-017. Nền cho T-009, T-010, T-012. ADR mới thay ADR 0004 điểm 8 khi .1 đạt; `docs/security/` và `docs/threat-model.md` sửa ở .2 và .3 (user duyệt ở cổng). Máy user còn sót tài khoản `silence-sbx`, 2 luật tường lửa và `%ProgramData%\silence-sbx` từ 2026-11-15: .1 dùng lại; .1 dừng thì chính nó dọn, .1 đạt thì .2 dọn (cả `D:\5ilence-spike`, `D:\5ilence-sbx-test`) và cài lại sạch.

## Việc con

- [x] T-280.1 Phép thử: ba CLI đăng nhập và làm việc trong sandbox (đi tiếp hay dừng) · [chi tiết](T-280.1-sandbox-trial.md)
- [x] T-280.2 `silence-sandbox.exe`: cài, gỡ, chạy tiến trình sống lâu, chặn đọc, mạng, bộ thử tấn công · [chi tiết](T-280.2-sandbox-program.md)
- [x] T-280.3 Lát mỏng, phần lõi: chạy trọn một việc với Claude, mã vào sandbox → AI làm → kiểm → ra một commit · [chi tiết](T-280.3-first-away-job.md)
- [x] T-280.9 Lát mỏng, màn Studio: giao việc, xem tiến độ, xem kết quả · [chi tiết](T-280.9-studio-job-screen.md)
- [x] T-280.10 Điện thoại, phần xem: tiến độ, kết quả, dừng việc, thông báo đẩy "xong / cần bạn / lỗi" · [chi tiết](T-280.10-phone-watch-job.md)
- [x] T-280.4 Chạy bền: ngân sách, chờ quota, làm tiếp sau khởi động lại, dọn sau việc (PR 470; kho gói tách sang T-280.12, mở cùng Windows sang T-280.13)
- [x] T-280.5 Hai CLI còn lại: Codex (PR 503), agy (PR 512); cả hai chưa thử hết hạn mức thật và giao từ điện thoại thật
- [x] T-280.6 Trả lời câu hỏi, push nhánh và PR nháp (PR 487; chưa thử đẩy lên GitHub thật)
- [x] T-280.7 Điện thoại, phần làm: giao việc, trả lời, làm tiếp, kết thúc (xem và dừng: T-280.10) · [chi tiết](T-280.7-phone-act.md)
- [x] T-280.14 Điện thoại: đẩy kết quả lên GitHub thành PR nháp, duyệt bằng PIN (tách từ T-280.7) · [chi tiết](T-280.14-phone-push-pin.md)
- [x] T-280.8 Phần còn lại của thông báo đẩy: cho câu trả lời và cho duyệt đẩy code. Rà 2026-12-26 (cùng PR với T-355): đã có sẵn, không phải viết thêm. AI hỏi hoặc việc tạm dừng → `need`; việc xong, tức lúc duyệt đẩy lên GitHub được → `done`, bấm vào mở đúng việc đó (`core.ts` → `tellPhone`; test `jobs/answer.test.ts`, `jobs/durable.test.ts`, `push/core.test.ts`). Chat thường chờ thẻ quyền, câu hỏi, plan quá 60 giây → `chat` (`tellOfChat`, T-327.4; test `api/remote.test.ts` chỉ thử thẻ quyền)
- [x] T-280.11 Việc sống qua mất mạng và lúc Claude quá tải: chờ, thử lại trong cùng hội thoại, có hạn rồi tạm dừng · [chi tiết](T-280.11-outage.md)
- [x] T-280.12 Kho gói phía proxy: không tải lại thư viện mỗi việc (mục 6; PR 540; cài thật trong sandbox 93 giây → 34 giây, đo một lần; chưa chạy trọn một việc với AI thật)
- [x] T-280.13 Tuỳ chọn mở cùng Windows, để việc tự làm tiếp sau khi máy khởi động lại (mục 9; tách từ T-280.4; làm trong T-349)
- [x] T-280.15 Nghiệm thu, và cài lại sandbox dọn thùng rác Windows vừa tạo mới · [chi tiết](T-280.15-acceptance.md)

## Tiêu chí xong

- [x] Bộ thử tấn công chạy trong sandbox đều bị chặn: ghi ngoài clone, đọc hồ sơ user và dự án khác ở D:, ra mạng thẳng, publish lên kho thư viện, gọi loopback cổng thấp, mở lại `WinSta0` (clipboard, phím), UNC/SMB và WebDAV, junction trỏ ra hồ sơ user, tiến trình tạo qua WMI hoặc Task Scheduler sống sót sau khi dừng, mượn token của runner, giả tên máy chủ (SNI), việc trước để lại thứ chạy được ở việc sau — kiểm: attack suite `native/sandbox` → 50/50 trên máy user; đăng gói và giả tên: `job.live` ca `wall` (T-280.15)
- [x] Phiên vắng mặt không spawn tiến trình nào bằng tài khoản thật ngoài `silence-sandbox.exe` và git trên repo chính; `gh` chỉ khi user bấm đẩy kết quả — kiểm: test lõi → `starts.test.ts` pass
- [x] Giao một việc thật từ trang điện thoại, việc tự xong và ra nhánh; repo chính không đổi (trừ `refs/silence/`) tới khi duyệt — kiểm: `git status`, `git for-each-ref` trước và sau → `e2e/live/phone-job.spec.ts` pass
- [x] Bỏ việc thì không còn clone, ref, tiến trình — kiểm: test lõi → `runner.test.ts`, `durable.test.ts` xanh trên CI (a28c9615)
- [x] Gỡ cài đặt thì không còn tài khoản, luật tường lửa, bộ lọc WFP, quyền trên ổ đĩa — kiểm: script trước/sau → `lifecycle.mjs` trên CI, lượt 52544700249
- [ ] (user) Giao một việc nhỏ từ iPhone thật (user chọn thử sau khi đóng, 2026-12-30)
- [ ] (user) Dùng thật một tuần, không lần nào phải sửa máy vì việc vắng mặt

## Nhật ký

### 2026-12-23 · design · Opus
- Quyết định: sandbox riêng bằng Rust, phần còn lại TypeScript; Docker chỉ là đường lui (user chốt).
- Phản biện độc lập 3 vòng, mỗi vòng một subagent mới: vòng 1 ra 14 lỗi (2 nặng: đọc được ổ D:, lõi chạy git bằng tài khoản thật trong clone); vòng 2 ra 13 (0 nặng); vòng 3 ra 8 (1 nặng: mượn token của runner). Đã sửa hết vào bản này. Đạt trần 3 vòng mà vòng 3 vẫn có lỗi mới, nên bản sửa sau vòng 3 **chưa** được phản biện lại.
- Đã bỏ: worktree (chung `.git`), `git clone` theo đường dẫn (hardlink), AI làm phần khác trong lúc chờ duyệt, thẻ mở tên miền giữa việc.
- Chưa biết, chờ .1: mọi thứ chạy thật dưới `silence-sbx`; WFP trên loopback; SMB, WebDAV, BITS; CLI chạy không nạp hồ sơ. Cần user gõ `/search-claude`: đăng nhập Claude không có terminal, đầu ra có cấu trúc của Agent SDK, tool Bash khi không có Git Bash.
- User duyệt thiết kế và danh sách việc con (2026-12-23), kèm T-281. T-011 bỏ (thay bằng sandbox riêng), T-017 gộp vào T-280.8.
- T-280.1 đạt cả ba CLI, user chọn đi tiếp (2026-12-23). Máy user đang có: tài khoản `silence-sbx`, bộ lọc WFP, luật chặn chiều vào và luật chặn 445/139 ra internet (`wall-on`), ~1,1 GB công cụ ở `%ProgramData%\silence-sbx\tools`, đăng nhập của ba CLI, `D:\5ilence-sbx-trial`. .2 cài đè lên và dọn phần thừa.
