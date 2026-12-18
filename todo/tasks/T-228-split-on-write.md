---
id: T-228
title: Tách worktree khi AI cần ghi (chỉ đọc tới lúc cần ghi, dừng mềm, tách, làm tiếp)
type: feature
status: todo
phase:
area: [core, studio]
size: L
model: opus
model-build:
depends: []
branch:
pr:
created: 2026-12-19
updated: 2026-12-19
---

## Ý bạn

- 👤 **Muốn:** chat nào sửa code, kể cả chat đầu tiên, cũng làm trong worktree riêng, không sửa thẳng repo chính: sửa sai hay muốn bỏ thì khó gỡ; chat khác mở song song dễ đọc nhầm code đang sửa dở.
- 👤 **Bác:** tách ngay lúc tạo chat hay theo chế độ Agent là thừa: "câu 1, 2 tôi đang hỏi thôi, câu 3 thì tôi mới cho sửa code".
- 🤖 **Đề xuất:** đoán từ prompt không đủ chắc (đoán "chỉ đọc" sai là ghi thẳng repo chính); dùng lần ghi đầu tiên làm tín hiệu: mỗi lượt bắt đầu ở repo chính với quyền chỉ đọc, lệnh đầu tiên chế độ chỉ đọc không cho thì dừng mềm, tách worktree, mở lại phiên ở đó, làm tiếp.
- 🤖 **Cảnh báo:** sau /phan-bien tìm ra 3 lỗ hổng của bản gốc (xem Thiết kế sơ bộ), đã vá trong "bản đã sửa".
- 👤 **Chọn:** bản đã sửa; pha đề xuất có bài thử 10 phút với cả ba CLI; làm trong Claude CLI.
- Nguồn: chat «Worktree cho agent song song» trong Claude desktop · 2026-12-19

## Mục tiêu

AI không bao giờ ghi vào repo chính; chat chỉ hỏi đáp không tốn worktree; chat có sửa thì có worktree riêng, bỏ được cả việc bằng một nút. Xong khi chế độ worktree mặc định của 5ilence chạy theo luồng dưới với Claude, và Codex/agy hoặc chạy được, hoặc lùi về tách lúc tạo chat có ghi rõ.

## Phạm vi

**Làm:**
- Luồng "chỉ đọc tới lúc cần ghi" trong lõi: lượt chạy ở repo chính, quyền như chế độ Ask (`permissions/modes.ts::askModeAllows`, đã chặn cả lệnh shell có ghi). Điểm kích hoạt = lệnh đầu tiên chế độ chỉ đọc không cho (sửa file, shell có ghi, chạy test, trình duyệt…).
- **Dừng mềm:** từ chối riêng lệnh đó, nhắn AI "dừng ở đây, nói ngắn bạn định sửa gì", để lượt tự kết thúc. Không dùng `session.abort` (Stop từ chối mọi lệnh sau và cắt cụt lượt).
- Tạo worktree (từ HEAD như `worktrees.ts::createWorktree`), mở lại phiên CLI ở worktree bằng resume theo ID, tự gửi lượt "làm tiếp".
- Tin "làm tiếp" ghi: thư mục mới (đường dẫn cũ → mới), "đọc lại file trước khi sửa", và danh sách file AI đã đọc mà khác giữa repo chính và worktree (thay đổi chưa commit của user, hoặc chat khác vừa gộp vào).
- Worktree dùng được ngay: chép file bị gitignore cần thiết (`.env`…; xem cách `.worktreeinclude` của Claude) và cài thư viện (nền hoặc khi cần).
- Spec + UI tối thiểu: công tắc Worktree (Auto/Always/Never, `WorktreeMenu`) và `WorktreeBanner` phản ánh việc tách giữa chat.

**Không làm:**
- Đoán từ prompt để tách sẵn (để sau, làm tối ưu nếu nhịp dừng phiền).
- Chép thay đổi chưa commit của user sang worktree (gộp bằng `git merge` cả nhánh, `worktrees.ts:164`, sẽ kéo chúng vào `main`).
- Đổi cách gộp/bỏ worktree.

## Đọc trước

- `packages/core/src/sessions/manager.ts::create` (dòng ~576–595: chọn tách hiện tại `want`/`reason`), `decide` / `decideInner`, `prompt`.
- `packages/core/src/worktrees/worktrees.ts` (`createWorktree`, `mergeWorktree`, `restoreWorktree`).
- `packages/core/src/permissions/modes.ts::askModeAllows`; `docs/security/permissions.md` → Thứ tự quyết định, mục Stop.
- `packages/core/src/backends/claude/toolMap.ts:23` (`EnterWorktree` đang tắt, lõi tự quản worktree); `backends/claude/index.ts` (`resume`, `updatedInput`).
- `.claude/rules/frontend-composer.md` (WorktreeMenu, WorktreeBanner), `docs/codemap.md` dòng worktree.

```
Claude làm gì: Desktop (chat thường) mặc định KHÔNG tách worktree. Chat nền (CLI --bg / agent view) mặc định đọc chung thư mục chính, tự chuyển sang worktree ngay trước lần sửa file đầu tiên, chặn sửa thẳng thư mục chính (worktree.bgIsolation). Worktree tạo từ origin/main; .worktreeinclude chép .env; không tự cài thư viện.
Nguồn: https://code.claude.com/docs/en/desktop#run-a-session-in-its-own-worktree, https://code.claude.com/docs/en/agent-view#how-file-edits-are-isolated, https://code.claude.com/docs/en/settings-reference#worktree-bgisolation, https://code.claude.com/docs/en/worktrees#copy-gitignored-files-into-worktrees
```

```
Claude làm gì: Agent SDK không đổi được cwd của phiên đang chạy; muốn chạy ở thư mục khác thì mở phiên mới với cwd đó và resume theo session ID, giữ đủ lịch sử. Resume tìm được phiên trong worktree git của cùng repo (từ v2.1.223 tìm cả ngoài thư mục dự án). Đổi cwd thì đổi settings/hooks/skills nạp theo thư mục; sessionStore khoá theo cwd.
Nguồn: https://code.claude.com/docs/en/agent-sdk/configuration#set-the-working-directory, https://code.claude.com/docs/en/agent-sdk/sessions#resume-by-id, https://code.claude.com/docs/en/agent-sdk/sessions#resume-across-hosts
```

## Thiết kế sơ bộ (từ chat bàn, pha design kiểm lại)

- **Đã so, điểm /10:** bản đã sửa 9 · bản gốc (dừng bằng Stop, không báo đường dẫn/file khác) 8 · đoán từ prompt + lưới an toàn 7,5 · tách ở ranh giới lượt theo chế độ 7,5 · Always 6 · tách giữa lượt bằng đổi đường dẫn 6 · Auto hiện tại 5 · đoán prompt không lưới 5 · Never 3.
- **Đã thử, bỏ:** tách giữa lượt bằng sửa đường dẫn lệnh — chỉ Claude sửa được input (`updatedInput`), Codex/agy chỉ allow/deny; CLI vẫn đứng ở repo chính nên `pnpm test` chạy trên code cũ.
- **3 lỗ hổng đã vá:** (1) worktree từ HEAD khác cái AI đã đọc khi repo chính có thay đổi chưa commit → báo file khác, bắt đọc lại; (2) đường dẫn đổi, Claude có thể đòi đọc lại trước khi sửa (suy đoán) → tin "làm tiếp" nói rõ; (3) Stop cắt cụt lượt → dừng mềm.
- **Phải đúng:** Codex (`app-server`) và agy (ACP) mở lại phiên ở thư mục khác mà giữ lịch sử. CLI nào không được → CLI đó tách lúc tạo chat khi lượt đầu ở chế độ Agent.

## Câu hỏi mở

- [ ] Bài thử 10 phút (pha design, mỗi CLI Claude/Codex/agy): AI đọc một file ở repo chính → mở lại phiên đó ở một worktree → bảo sửa file đó. Ghi: giữ lịch sử không, có đòi đọc lại không, có sửa nhầm đường dẫn cũ không.
- [ ] Mặc định mới cho công tắc Worktree: Auto = luồng này? (quyết định sản phẩm, hỏi ở cổng duyệt)

## Cách làm (user dặn, 2026-12-19)

- Làm trong **Claude CLI** (có code mode tiết kiệm token), không làm ở Claude desktop.
- **Tự động làm, không hỏi user** ("Bạn tự động làm, không cần hỏi tôi"): cổng duyệt coi như đã duyệt khi vòng `/phan-bien` cuối không ra lỗi mới; câu hỏi mở thì tự chọn phương án khuyến nghị, ghi lý do vào Thiết kế. Vẫn dừng hỏi khi phải chạm `docs/security/` hay luật chặn lệnh, hoặc bài thử cho thấy phải đổi phạm vi.
- Đầu tiên tự xếp loại việc và báo một dòng.
- Chưa có kế hoạch → design/plan bằng **Opus effort high**; rà đề xuất bằng `/phan-bien` qua **subagent độc lập** tới khi một vòng không ra lỗi mới, tối đa 2 vòng; rồi cổng duyệt.
- Viết code: effort **medium**.
- Xong: verify, commit, push, mở PR, bật Auto-fix, merge khi CI xanh; các bước git effort **low**. Đổi effort: tự đổi nếu làm được, không thì nhắc user một dòng.
