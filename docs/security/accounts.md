---
description: Kho tài khoản CLI của Studio (T-227) — thư mục riêng của mỗi tài khoản Claude và Codex, bản sao đăng nhập agy, khoá ở đâu, ai đọc được, đổi tài khoản không làm mất đăng nhập ra sao, giới hạn.
type: spec
code:
  - packages/core/src/accounts/vault.ts
  - packages/core/src/accounts/slots.ts
  - packages/core/src/accounts/gate.ts
  - packages/core/src/accounts/accounts.ts
  - packages/core/src/accounts/login.ts
  - packages/core/src/accounts/tryAccount.ts
  - packages/core/src/accounts/accountHome.ts
  - packages/core/src/accounts/accountInfo.ts
  - packages/core/src/accounts/profile.ts
  - packages/core/src/accounts/claudeHome.ts
  - packages/core/src/accounts/codexHome.ts
  - packages/core/src/sessions/chatAccounts.ts
  - packages/core/src/sessions/inUse.ts
  - packages/core/src/backends/agy/account.ts
  - apps/studio/src/main/accountsKey.ts
  - apps/studio/src/main/verifyPage.ts
---
# Kho tài khoản CLI

TL;DR: Claude và Codex: mỗi tài khoản thêm là một thư mục riêng mà CLI tự đăng nhập, đổi tài khoản = đổi thư mục. agy: Studio cất bản sao file đăng nhập, mã hoá bằng khoá chỉ user Windows đó mở được; đổi = đổi file khi agy rảnh, luôn cất lại bản đang dùng trước. Đăng nhập của terminal không bao giờ bị ghi. Không có token nào đi qua RPC, log hay audit. Thiết kế và lý do: [T-227](../../todo/tasks/archive/T-227-multi-account/README.md) → Thiết kế chung.

## Cất gì, ở đâu

| Thứ | Chỗ | Bí mật? |
| --- | --- | --- |
| Mỗi tài khoản đã thêm: bản sao file đăng nhập (agy), email và tên thư mục (Claude, Codex) | `<coreDataDir>/accounts/<cli>/<id>.bin` — AES-256-GCM, iv ngẫu nhiên | Có, đã mã hoá |
| Danh sách: nhãn, email, khoá danh tính (`account_id` + email), ngày thêm/dùng | `<coreDataDir>/accounts/index.json` | Không (không có token) |
| Khoá 32 byte | `<coreDataDir>/accounts/key.bin` — niêm bằng Electron `safeStorage` (Windows: DPAPI của user) | Có, đã niêm |
| Đăng nhập Codex của terminal | `~/.codex/auth.json`: 5ilence chỉ đọc email và mã tài khoản, không chép, không ghi | Có, chữ thường, do Codex quản |
| Đăng nhập của tài khoản Codex đã thêm | `~/.codex-accounts/<id>/auth.json`, do Codex tự ghi; cũng chỉ đọc email và mã tài khoản | Có, như `~/.codex` |
| Tài khoản Codex đang dùng | `<coreDataDir>/accounts/codex-active.json` (email, tên thư mục); không có file = đăng nhập của terminal | Không |
| Đăng nhập của tài khoản Claude đã thêm | `~/.claude-accounts/<id>/` — do Claude Code tự ghi, 5ilence không đọc; kho chỉ có email và tên thư mục | Có, như `~/.claude` |
| Tài khoản Claude đang dùng | `<coreDataDir>/accounts/claude-active.json` (email, tên thư mục); không có file = đăng nhập của terminal | Không |
| Tài khoản agy đang dùng | `<coreDataDir>/agy/antigravity-cli/antigravity-oauth-token` hoặc `antigravity-oauth-token-unified` (tên đầu: tài khoản đăng nhập bằng `agy acp` trước T-425; kèm file rỗng `…-unified-session` với file sau) + `<coreDataDir>/agy/silence-account.json` (email, không bí mật) | Có, chữ thường, chỉ khi đã chọn một tài khoản đã cất |

- Studio main mở khoá rồi gửi cho lõi qua `parentPort` (`{type: "vault-key"}`) trước `connect`; **không** qua biến môi trường (lõi truyền env cho CLI con). Lõi chỉ giữ khoá trong bộ nhớ.
- Không mở được khoá (user Windows khác, hồ sơ bị đặt lại) → kho báo `unavailable`, không xoá gì; mục không giải mã được hiện "cần đăng nhập lại".
- **Làm lại khoá** (T-437.1, `accountsKey.ts::resetKey`): chỉ khi user bấm **Start over** trong Settings. Studio main thử mở khoá cũ lần nữa, mở được thì dùng lại; không thì đổi tên `key.bin` thành `key.bin.<giờ>.old`, tạo khoá mới rồi gửi cho lõi. Mọi tài khoản đã thêm phải đăng nhập lại; danh sách máy chủ MCP dùng chung cũng niêm bằng khoá này nên phải nhập lại. Lõi, điện thoại và AI không gọi được lệnh này.
- Ai đọc được: process chạy dưới đúng user Windows đó (DPAPI). Kho chống lộ qua bản sao lưu / thư mục dữ liệu bị chép đi; **không** chống mã độc chạy dưới cùng user (nó đọc được cả file đăng nhập chữ thường của CLI).

## Không bao giờ

- Trả token qua RPC (`accounts.*` chỉ trả nhãn, email, trạng thái), ghi vào log, audit (`account_switch` / `account_add` / `account_remove` chỉ có cli, nhãn), hay sự kiện.
- Cho client từ xa (điện thoại) gọi `accounts.*`.
- Xoá tài khoản khi một lần đăng nhập của CLI đó đang mở, hay ngược lại (T-422): lần đăng nhập lưu tài khoản và đưa nó vào dùng, nên việc này sẽ huỷ việc kia. Lõi từ chối (`login_running`), nút xoá trong Settings mờ đi.
- Đăng xuất CLI khi xoá tài khoản khỏi Studio: đăng xuất có thể huỷ token trên máy chủ; xoá chỉ bỏ bản sao trong kho.
- Chạy lệnh đăng nhập trên thư mục cấu hình đang dùng: `codex login` trên `~/.codex` đã đăng nhập thì huỷ token cũ trên máy chủ (phép thử 2026-12-18). Thêm tài khoản luôn dùng một thư mục trống: thư mục của chính tài khoản đó (Claude, Codex), hoặc `<coreDataDir>/accounts/tmp-<id>` (agy), xoá ngay sau đó; lõi khởi động thì xoá thư mục tạm còn sót.

## Đổi tài khoản không làm mất đăng nhập

Bước 3–5 là của agy; Claude và Codex chỉ ghi tên thư mục ở bước 4.

1. Chỉ khi CLI rảnh: không chat nào đang chạy lượt bằng CLI đó, không review/delegate nào dùng nó.
2. Mọi tiến trình của CLI đi qua **cổng** (`accounts/gate.ts`): đóng cổng, đóng các phiên đang mở, chờ mọi tiến trình thoát (Windows: theo dõi tới khi cả cây tiến trình đóng ống; quá hạn thì `taskkill /T /F`). Không còn tiến trình nào có thể ghi token cũ đè token mới.
3. **Lưu ngược theo danh tính**: bản đang dùng (token có thể đã tự làm mới) cất vào đúng mục khớp danh tính; không khớp mục nào thì thêm mục mới.
4. Ghi bản mới bằng file tạm + đổi tên. Lỗi ở bất kỳ bước nào → file cũ còn nguyên, cổng mở lại.
5. Sau mỗi lượt, bản đang dùng được cất lại vào mục khớp (token tự làm mới không làm bản trong kho cũ đi).

## Tài khoản của từng chat (T-418.2)

Claude và Codex: hai chat chạy cùng lúc bằng hai tài khoản được, vì mỗi tài khoản là một thư mục, không file nào bị tráo. Chưa có giao diện (T-418.4).

- **Chat không chọn** thì theo tài khoản đang dùng, kể cả chat mới. **Chat đã chọn** (`session.set_account`, chỉ client cục bộ) giữ tài khoản đó: lưu trong `chat.jsonl` (`account`, chỉ có mã, không email vì AI khác được đọc file này), còn nguyên sau khi mở lại, tua lại, và sang cả bản fork. Nút đổi ở Settings không đổi chat đó, chỉ đóng AI của nó để mở lại.
- **Đổi** chỉ đóng AI của chat đó, chỉ khi nó rảnh; tin kế nối tiếp cùng phiên. Còn lệnh chạy nền thì từ chối (`background`) tới khi user đồng ý (`force`). Ghi lựa chọn hỏng thì không đổi gì.
- **AI phụ:** cùng AI với chat thì dùng tài khoản của chat, AI khác thì dùng tài khoản đang dùng. Danh sách model, lời commit: tài khoản đang dùng.
- **Không lặng lẽ đổi:** tài khoản của chat bị xoá, hay không đọc được danh sách hoặc file chat, thì báo lỗi; không chạy bằng tài khoản khác. Riêng chat chưa chọn thì về đăng nhập của terminal khi xoá tài khoản đang dùng.
- **Xoá** bị từ chối khi có chat hay AI phụ đang chạy bằng nó, hoặc chat của nó còn lệnh chạy nền. Từ lúc bắt đầu xoá, không chat nào mở hay chọn được nó. Claude cần khoảng 3,5 giây mới thoát hẳn sau khi đóng (đo 2.1.358, Windows), nên lõi chờ 4 giây rồi mới xoá thư mục; đổi tài khoản thì không chờ.
- **Đăng nhập lại** cùng tài khoản: chat mở AI ở thư mục mới từ tin kế; thư mục cũ còn chat mở thì để lần khởi động sau dọn.

### Hạn mức và đăng nhập theo tài khoản (T-418.3)

- Số hạn mức, lịch tự chạy tiếp, dấu "cần đăng nhập" và danh sách model tính theo AI + tài khoản (`sessions/inUse.ts`). Một tài khoản hết hay đăng xuất thì chỉ chat và AI phụ chạy bằng nó dừng.
- Báo cáo của một tiến trình tính cho tài khoản nó được mở, kể cả khi về trễ sau khi chat đã đổi tài khoản; không làm lượt đang chạy thành hết hạn mức.
- **Chat không tự gửi tin bằng tài khoản khác lúc nó dừng.** Lịch tắt, chờ user bấm, khi: chat đổi tài khoản; Settings đổi tài khoản đang dùng (chỉ chat không có lựa chọn riêng); tài khoản bị xoá; terminal đổi người. Lõi kiểm lại ngay trước khi gửi, và hoãn khi đang đổi tài khoản.
- **Terminal đổi người:** lõi hỏi terminal là ai sau mỗi lượt chạy bằng terminal và trước khi một lịch của nó tự chạy (Claude, Codex; agy không cho biết). Khác người thì bỏ số và lịch của hàng terminal, mở lại AI ở tin kế. `<coreDataDir>/accounts/terminal.json` nhớ người lần trước bằng mã băm, không email. Lượt (hay AI phụ) bắt đầu trước khi đổi người thì số của nó không tính cho ai và chat đó chờ user bấm (`AccountsInUse.former`): tài khoản đã thêm luôn là một người, terminal chỉ là một chỗ đăng nhập.
- Lõi chỉ đề xuất tài khoản còn nhiều nhất (`accounts.best`), không tự đổi.

### Cùng một tài khoản ở terminal và 5ilence (T-437.1)

Thêm được đúng tài khoản terminal đang dùng (Claude, Codex, agy): đó là một lần đăng nhập mới, có token riêng, không bên nào đọc hay ghi token của bên kia. Hai hàng là cùng một người theo khoá danh tính, không theo email (một email có thể ở hai tổ chức), nên chung hạn mức: 5ilence không mời đổi qua lại khi hết. **Chưa kiểm với tài khoản thật** hai lần đăng nhập có sống cùng nhau lâu dài không; kiểm xong trước khi T-437.3 bỏ hàng terminal.

### AI hỏi về tài khoản (T-438)

Công cụ `current_account` kể mọi tài khoản của mọi AI cho AI của bất kỳ chat nào (ai được biết gì: [permissions.md](permissions.md)).

- **Gói, tổ chức, ngày tạo** (`accounts/profile.ts`): Claude từ `oauthAccount` trong `.claude.json` của thư mục tài khoản (terminal: thư mục home, hoặc `CLAUDE_CONFIG_DIR`); Codex từ `id_token` trong `auth.json`. Email trong đó khác email của tài khoản thì bỏ. agy không cho biết gói (1.6.7).
- **Hạn mức:** đúng các mức (5 giờ, tuần…) trong báo cáo gần nhất của AI, kèm lúc đo, giữ ở `limits.json` → `windows`. Chỉ để trả lời; lịch tự chạy tiếp không đọc nó. Số đã qua giờ đặt lại thì nói là chưa biết.
- **Không mở Claude hay Codex để hỏi:** tiến trình đó có thể cản việc đổi, xoá tài khoản hoặc ghi lại đăng nhập vừa xoá, và Claude trả rỗng cho tài khoản đã thêm (đo 2027-01-02). Chỉ agy đang dùng được hỏi lại khi số quá 5 phút, chờ tối đa 5 giây. Tài khoản lâu chưa dùng trong 5ilence vì thế là "chưa biết".
- **Lõi không gộp, không xếp hạng** (user chọn 2027-01-02): AI tự so sánh. Cùng một tài khoản ở terminal và 5ilence vẫn là hai hàng, mỗi hàng số của nó, có ghi là chung một hạn mức. Đăng nhập agy của terminal không có số, vì không biết số đó của ai.

## agy (T-227.4)

- Đăng nhập agy của terminal và app Antigravity nằm ở Windows Credential Manager. Studio **không đọc, không sửa** nó; đó là hàng đầu của Antigravity trong Settings → Accounts, mang email của nó (chưa biết email thì "Terminal account"), mặc định.
- Chọn tài khoản đã cất → lõi ghi token vào thư mục agy riêng của lõi và chạy `agy acp` với `AGY_CLI_FORCE_FILE_TOKEN_STORAGE=true` (agy bỏ qua Credential Manager). Terminal và app Antigravity không đổi theo.
- Chế độ xét theo `silence-account.json`, không theo token: Google thu hồi đăng nhập thì agy báo cần đăng nhập, không lặng lẽ chạy bằng tài khoản của terminal.
- Thêm tài khoản: `agy login` (T-425; trước đó là `authenticate` của `agy acp`, T-422) với `USERPROFILE` / `HOME` trỏ vào thư mục tạm; email lấy từ `agy login --status`. Xoá tài khoản đang dùng → về đăng nhập chung trước.
- **Google đòi xác minh lúc thêm** (T-421, T-425): `agy login` không lưu gì và in link xác minh, nên xác minh xong phải chọn lại tài khoản một lần. Hiếm khi đăng nhập đã lưu mà câu hỏi thử mới bị từ chối: lõi lấy link từ lời agy nói lúc đó (`tryAccount.ts` → `Heard`: lỗi, câu trả lời, nhật ký của đúng tiến trình đó); không có link thì kết thúc, tài khoản vẫn được lưu. Ai có link là làm thay được tài khoản, nên:
  - Lõi giữ link trong bộ nhớ, tối đa 10 phút, tới khi user bấm Continue, huỷ hay đóng Studio. Link không vào log, audit (`account_verify_page` chỉ có tên cli), sự kiện, giao diện, điện thoại hay AI.
  - Chỉ khi user bấm Verify, Studio main mới hỏi lõi link và mở trình duyệt (`verifyPage.ts`). Lõi và main cùng kiểm: chỉ `https://accounts.google.com/`; link khác coi như không có.
  - Continue đăng nhập lại; đăng nhập đã lưu thì chỉ hỏi thử lại, không mở trình duyệt, và huỷ thì tài khoản vẫn được giữ. Đã mở trang xác minh mà Google vẫn từ chối thì Settings nói đúng như vậy; 5ilence không làm Google nhận nhanh hơn được. Đi từ thẻ lỗi của chat thì phải đúng email của thẻ; tài khoản khác bị từ chối và không lưu.
- **Hỏi thử sau khi thêm** (T-421, `tryAccount.ts`): chép đăng nhập vào thư mục tạm `accounts/tmp-<id>`, chạy `agy acp` ở đó cho một câu ngắn (tốn một ít hạn mức), xoá khi agy đã thoát. Không đổi tài khoản đang dùng. agy không trả lời thì tài khoản vẫn được lưu, Settings nói lý do.
- Biến trên không có trong tài liệu của Google (kiểm trên agy 1.6.0, 2026-12-22). Bản sau bỏ nó thì agy quay về đăng nhập chung trong khi Settings vẫn ghi tài khoản đã chọn: kiểm lại khi nâng agy.
- Điều khoản: Antigravity mục 6(a) cấm dùng token của họ trong phần mềm ngoài runtime chính thức; Studio cất token nhưng chỉ `agy` dùng nó, và chưa ai xác nhận việc đổi giữa các tài khoản của mình khi hết quota là được phép. User đã biết và chọn cách này (2026-12-22).

## Claude (T-227.3)

- **Không tráo file đăng nhập:** Anthropic không cho nhà phát triển cất đăng nhập Claude.ai. Mỗi tài khoản thêm vào là một `CLAUDE_CONFIG_DIR` riêng, Claude Code tự đăng nhập trong đó. Đổi tài khoản = đổi thư mục cho lần mở Claude kế; đăng nhập của terminal là hàng riêng, không bao giờ bị đụng.
- **Dùng chung với thư mục chính** (`accounts/claudeHome.ts`, làm lại trước **mỗi** lần mở Claude): junction `projects` (lịch sử, memory), `skills`, `plans`, `agents`, `agent-memory`, `commands`, `plugins`, `rules`, `output-styles` (thư mục chính thiếu thì tạo, trừ `output-styles`; không nối được thì chỉ `projects` mới chặn mở Claude); `CLAUDE.md` là một dòng import, chữ Claude ghi thêm vào đó được chuyển vào cuối `CLAUDE.md` chính ở lần mở kế hoặc khi xoá tài khoản (`bringRules`); `settings.json` chép một chiều từ thư mục chính, nên sửa cài đặt ở `~/.claude`. Chép settings trước khi nối: `cleanupPeriodDays` quyết định Claude giữ lịch sử bao lâu.
- **Không theo sang:** connector claude.ai, MCP server cấp user.
- **Thêm:** `claude auth login` của bản kèm Agent SDK, trong thư mục mới. Link in ra màn hình kết thúc bằng một mã phải dán, nên lõi lấy link quay về máy này qua `BROWSER` giả (`login.ts::browserStandIn`).
- **Chat của tài khoản khác:** Claude Code ghi chủ vào transcript (`session-owner`). Lõi truyền cờ chính thức `--allow-account-switch` khi resume, chỉ khi user từng thêm tài khoản (kể cả đã xoá hết); không sửa dòng chủ. Resume hỏng thì một lỗi, tin kế mở phiên mới kèm cả chat và một dòng báo. Ở terminal, mở chat của tài khoản kia bằng `claude --resume` ra một bản sao.
- **Không mất file của user:** thư mục mang tên dùng chung mà lại là thư mục thật (vd Claude tự tạo `output-styles`) thì nội dung được chép về thư mục chính trước khi nối hay xoá (`carry`; trùng tên khác nội dung thì giữ cả hai). Chép không được thì giữ thư mục đó, đăng nhập vẫn xoá. Đăng nhập lại cùng tài khoản: MCP server cấp user của nó được mang theo (`succeed`).
- **Xoá:** gỡ từng junction trước, chỉ khi không còn liên kết nào mới xoá thư mục. Lõi chỉ xoá thư mục có dấu `.5ilence.json` của chính nó (Studio thử với `SILENCE_CORE_DATA` khác không đụng tài khoản thật). Test đổi chỗ bằng `SILENCE_CLAUDE_ACCOUNTS`.
- **Thư mục mất, hay tài khoản bị đăng xuất:** báo lỗi đăng nhập, chỉ về Settings → Accounts; không lặng lẽ chạy bằng tài khoản của terminal.
- **Quyền:** ngoài dữ liệu lõi vì Claude ghi memory qua đường này. `settings.json` ở đó là `POLICY_TAMPER`, `.credentials.json` là bí mật. File mà công cụ của Claude mở qua junction được xét theo chỗ thật trong `~/.claude` (`asInMain`). Còn hở: lệnh shell gọi file bằng đường `~/.claude-accounts/…` không khớp luật user viết cho `~/.claude/…`; và `cd $CLAUDE_CONFIG_DIR` rồi ghi `settings.json` thì hỏi chứ không chặn cứng. Cả hai vẫn hỏi vì ở ngoài workspace, trừ khi bật Bypass.
- **Điều khoản:** chưa tra Anthropic có cho một người dùng nhiều gói để thêm hạn mức hay không. User đã biết và duyệt (2026-12-27).

## Codex (T-418.1)

Làm như Claude: mỗi tài khoản thêm vào là một `CODEX_HOME` riêng (`accounts/codexHome.ts`). Trước đó 5ilence tráo `~/.codex/auth.json`, nên terminal bị đổi tài khoản theo. Phép đo trên Codex thật: [codex-app-server.md](../adapters/codex-app-server.md) → Nhiều tài khoản.

- **Dùng chung mọi thứ trong thư mục chính, trừ một danh sách ngắn** (`codexHome.ts` → `own`; user chọn 2027-01-01, vì liệt kê thứ cần chung thì luôn sót), làm lại trước **mỗi** lần mở Codex:
  - Chat (`sessions`, `archived_sessions`) và khoá ghi (`thread-writer-locks`): junction, thiếu một cái thì không mở Codex.
  - Mọi thư mục khác (`skills`, `rules`, `prompts`, `plugins`, `memories`, `generated_images`, `agents`, thứ Codex thêm sau này): junction; không nối được thì vẫn mở.
  - File (`AGENTS.md`, `hooks.json`, `.env`…, tới 1 MB): chép một chiều, nên sửa ở `~/.codex`. Xoá ở đó thì bản chép cũng mất ở lần mở kế. `config.toml` cũng chép, có sửa: file gọi bằng đường tương đối thành đường đầy đủ.
  - Cơ sở dữ liệu: qua `CODEX_SQLITE_HOME` (`sqlite_home` của user, không thì thư mục chính).
  - **Riêng từng tài khoản:** `auth.json`; đăng nhập của máy chủ MCP (`.credentials.json`), nên công cụ cần đăng nhập phải đăng nhập lại; cache, nhật ký, file tạm, khoá, `*.jsonl`, tên bắt đầu bằng dấu chấm (trừ `.env`). `cap_sid` (mã sandbox Windows, không phải đăng nhập) được gộp từ thư mục chính.
- **Đăng nhập luôn ở file**, chữ thường (user duyệt 2027-01-01; trước T-418.1 bản cất được mã hoá, nhưng Codex chỉ đọc được file thường), trong thư mục đó, kể cả khi cấu hình chính dùng keyring. Biến `CODEX_API_KEY`, `CODEX_ACCESS_TOKEN` không đi theo, để không thắng đăng nhập của tài khoản. `OPENAI_API_KEY` để nguyên cho lệnh của user: Codex 0.178.0 không dùng nó khi đã có `auth.json` (đo trong `codexHome.live.test.ts`).
- **Bỏ một thư mục** (xoá tài khoản, đăng nhập lại, dọn lúc khởi động): `auth.json` xoá trước tiên. Thư mục từng chạy Codex để lại dấu `.5ilence.json` (`gone`) và junction `sessions`, `archived_sessions`, `generated_images` (ảnh Codex tạo không mất; user chọn 2027-01-01), vì Codex ghi đường dẫn chat và ảnh qua thư mục đó. Nhật ký và file tạm của Codex ở đó thì mất. **Xoá tay thư mục này thì các chat tạo ở tài khoản đó không mở lại được.** Codex sót lại ghi `auth.json` lần nữa thì lần khởi động kế xoá.
- **Chat đang mở ở một Codex khác** (vd terminal): chờ tối đa 5 giây rồi báo lỗi, không mở hội thoại mới.
- **Bản sao đăng nhập từ trước T-418.1** không dùng được nữa: Settings bảo thêm lại tài khoản; thêm lại thì bản sao cũ bị ghi đè. Kể cả bản sao của chính tài khoản đang đăng nhập ở terminal (T-437.1).
- **Codex đặt cơ sở dữ liệu trong thư mục tài khoản** (bản sau bỏ `CODEX_SQLITE_HOME`): lõi thấy ngay khi Codex khởi động, trước khi mở chat, và báo lỗi thay vì tách chat làm hai.
- **Quyền:** `auth.json` của Codex là bí mật ở cả hai nơi, cả khi viết `$CODEX_HOME/auth.json` hay đường đầy đủ tới thư mục user đặt ở `CODEX_HOME`. `config.toml`, `hooks.json`, `rules` trong `~/.codex-accounts`, hay viết qua `$CODEX_HOME`, là `POLICY_TAMPER`; viết thẳng `~/.codex/config.toml` thì hỏi.

## Giới hạn đã biết

- Chỉ Windows.
