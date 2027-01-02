---
id: T-435
title: Worktree theo quy định của dự án, mặc định ở thư mục chính như Claude desktop; đặt ở .5ilence/worktrees và có tên dễ hiểu
type: feature
status: todo
phase:
area: [core, studio]
size: L
model:
model-build:
effort:
effort-build:
depends: []
branch:
created: 2027-01-02
updated: 2027-01-02
---

## Ý bạn

- 👤 **Hỏi:** 5ilence tạo worktree thế nào, giống hay khác ShanFlow, ai giống Claude hơn.
- 👤 **Muốn:** đặt worktree trong repo ở `.5ilence/worktrees`; đặt được tên.
- 👤 **Hỏi:** có nên tách worktree khi commit không. 🤖 **Trả lời:** không; trước lúc commit các chat vẫn sửa chung thư mục nên phần của nhau đã trộn lẫn.
- 👤 **Muốn:** "làm giống claude code desktop mặc định làm được không, không cứng nhắc, phụ thuộc người dùng quy định thế nào trong file".
- 🤖 **Đề xuất:** mặc định ở thư mục chính, AI đọc `CLAUDE.md` / `AGENTS.md` rồi tự chuyển; nút trong Studio thắng file; vẫn giữ mức Auto.
- 👤 **Chọn:** "ghi thành hai việc, làm worktree trước rồi tới thư mục .5ilence dùng chung" (phần sau: T-436).
- Nguồn: chat hỏi về logic tạo worktree · 2027-01-02

## Mục tiêu

Chat làm theo quy định worktree của từng dự án thay vì luôn tự tách. Dự án không quy định gì thì chat ở thư mục chính, như Claude desktop.

## Phạm vi

**Làm:**
- Thứ tự quyết định: nút user chọn cho chat > quy định trong file dự án > mặc định (thư mục chính). Mức Auto (tách khi AI sắp sửa) vẫn chọn được, chỉ không còn là mặc định.
- Công cụ của lõi để AI tự chuyển chat sang worktree, dùng chung cho Claude, Codex, agy; dùng lại phần chuyển giữa lượt của T-228. Nhận cả worktree do script của dự án tạo ra, không tạo thêm cái thứ hai.
- Vị trí `<repo>/.5ilence/worktrees/<tên>`, ẩn khỏi git mà không sửa `.gitignore` của repo. Worktree cũ ở `%LOCALAPPDATA%\silence\worktrees` vẫn mở lại, gộp, xoá được.
- Tên theo quy định của dự án; không có thì theo tên chat, trùng thì thêm số. Mức Always cho sửa tên trước khi tạo.
- Cảnh báo khi chat khác đang chạy cùng thư mục chính.

**Không làm:** tách lúc commit; mang thay đổi chưa commit sang (T-089 bước 2); cài thư viện, push, mở PR (T-089); các thư mục khác trong `.5ilence` (T-436).

## Đọc trước

- `packages/core/src/worktrees/worktrees.ts`: `worktreeBase`, `createWorktree`, `findWorktree` (nhận worktree của 5ilence theo thư mục gốc và tiền tố nhánh `silence/`), `restoreWorktree`.
- `packages/core/src/sessions/manager.ts`: `create`, `splitWanted`, `splitAndContinue`, `touchesMain`; `sessions/split.ts`.
- `packages/core/src/backends/claude/toolMap.ts` → `DISALLOWED`: `EnterWorktree` bị chặn vì lõi quản lý worktree và Risk Engine xét đường dẫn theo thư mục của chat.
- Spec nút Worktree: `docs/frontend/composer.md`. Việc cũ: T-228 (tách khi sửa), T-166 (mở lại, fork), T-146 (dọn).
- ShanFlow cho Claude dùng `EnterWorktree` rồi cập nhật phiên theo: `main/session/entered-worktree.ts` (`D:\vuhieu\refs\shanflow.map.md` → Worktree). Chỉ lấy ý tưởng.

**Claude làm gì** (tra 2027-01-02; trang desktop và agent view chỉ đọc qua bản tóm tắt):
- CLI: `.claude/worktrees/<tên>/`, nhánh `worktree-<tên>`, `-w <tên>`, bỏ trống thì tự sinh tên; mặc định tách từ nhánh chính trên remote, `worktree.baseRef: "head"` thì từ commit ở máy. Nhờ Claude giữa phiên thì dùng `EnterWorktree`. [worktrees](https://code.claude.com/docs/en/worktrees)
- Desktop: Worktree mặc định tắt, bật trước khi mở phiên; đổi được vị trí và tiền tố nhánh. [desktop](https://code.claude.com/docs/en/desktop)
- Phiên chạy nền: tự chuyển sang worktree trước khi sửa file, tắt bằng `worktree.bgIsolation: "none"`. [agent view](https://code.claude.com/docs/en/agent-view)

## Bối cảnh

Rủi ro đã thấy khi đọc code, chưa chạy thử:
- Worktree nằm trong thư mục chính thì `touchesMain` sẽ coi mọi lần sửa trong worktree là sửa thư mục chính và chặn hết; lệnh shell có đường dẫn worktree cũng vậy.
- Chat ở thư mục chính sẽ coi worktree của chat khác là file trong dự án: cần luật chặn riêng. Đụng luật quyền, nên theo `.claude/rules/security-permissions.md`.
- Bộ theo dõi file (`packages/core/src/fs/watch.ts`) quét cả repo: cần bỏ qua `.5ilence/worktrees`.
- Repo 5ilence có luật tạo worktree bằng script riêng; Auto tách trước khi script chạy nên dễ thành hai worktree cho một việc.
- AI đọc file rồi làm theo nên có lúc quên; muốn chắc thì user chọn Auto hoặc Always.

Liên quan: T-434 (Claude gọi thẳng CLI) có thể đổi cách đưa công cụ của lõi cho Claude.

## Câu hỏi mở

- [ ] Worktree tách từ commit ở máy (như hiện nay) hay nhánh chính trên remote (như Claude CLI)?
- [ ] Chat chạy khi user vắng mặt có dùng mặc định thư mục chính không, hay luôn Auto?
