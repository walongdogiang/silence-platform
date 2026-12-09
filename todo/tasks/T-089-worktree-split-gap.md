---
id: T-089
title: Luồng giao code của chat: worktree riêng mặc định → nút Push + mở PR (hoặc gộp ở máy khi repo không có remote) → theo dõi CI → merge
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
created: 2026-11-30
updated: 2026-12-09
---

## Ý bạn

- 👤 **Hỏi:** chat A đang sửa dở một file, mở chat B cũng sửa file đó, sao B không được tạo worktree riêng? Claude desktop / CLI xử lý sao, có tận dụng được gì từ CLI không?
- 🤖 **Trả lời:** luật tách của lõi (1.11) chỉ đếm chat đang mở trong lần chạy này; tắt app thì lõi quên A nên B làm thẳng thư mục chính, chồng lên phần dở của A. Desktop và CLI không tự đoán: người dùng chọn worktree lúc mở chat (`claude -w`), và Claude nhớ chat nào thuộc worktree nào khi resume.
- 👤 **Chọn:** thêm vào Later, bước 1 nghiên cứu SDK, bước 2 vá lỗ hổng.
- Nguồn: chat làm T-032.2 · 2026-11-30

- 👤 **Chọn (2026-12-09, chat T-166):** viết lại việc này theo một luồng duy nhất do lõi quản lý (phản biện: dòng nhắc PR trên thẻ gộp là vá sai tầng; luật tách "auto" là gốc sinh lỗi). Nguồn: chat làm T-166.

## Mục tiêu

Code của mỗi chat đi tới `main` theo một luồng rõ, không đè lên chat khác: **chat → worktree riêng → nút giao code đúng theo repo → theo dõi CI → merge → dọn worktree**. Không còn đoán lúc nào tách, không cần chữ nhắc. `model: opus` vì là thiết kế lại luồng worktree.

## Phạm vi

`size: L` → khi bắt đầu thì tách việc con (skill `todo` → Việc cha / việc con). Thứ tự đề xuất:

1. **Worktree riêng mặc định.** Chat sửa code trong repo git luôn có worktree riêng từ đầu (bỏ đoán "auto"; lỗ đã biết: A rảnh lúc B mở, sau đó A chạy lại → hai chat sửa chung thư mục). Lựa chọn "never" theo từng chat vẫn giữ; cài đặt mặc định lưu được. Nghiên cứu trước: Agent SDK có tuỳ chọn như `claude -w` không (đã tra 2026-11-30: CLI có `--worktree`, tool `EnterWorktree` adapter đang chặn, [đối chiếu](../../docs/adapters/desktop-parity.md)); lõi vẫn quản lý worktree cho mọi CLI (ADR 0007).
2. **Bước chuẩn bị worktree.** Worktree mới không có `node_modules`/bản build (`createWorktree` không chép gì) → chạy bước chuẩn bị (vd lệnh cài theo lockfile, cấu hình được theo repo) một lần khi tạo, báo rõ đang chuẩn bị; hỏng thì báo, chat vẫn dùng được. Rủi ro lớn nhất của bước 1: thiếu bước này thì mỗi chat chậm.
3. **Một nút chính trên thẻ, theo repo.** Repo có remote → **Push và mở PR** (lõi commit, push nhánh, `gh pr create`; push là thao tác ra ngoài: bấm nút = đồng ý lần đó, ghi audit; thiếu `gh`/chưa đăng nhập thì nói cần làm gì). "Gộp ở máy" vào menu phụ. Repo không có remote → **Gộp vào <base>** như hiện nay. Kiểm nhánh worktree như `mergeWorktree` (T-166) trước khi push.
4. **Sau khi có PR:** nối vào theo dõi PR + Auto-fix + merge khi CI xanh ([ADR 0003](../../docs/adr/0003-pr-watch.md), [spec](../../docs/pr-watch.md)); PR đã merge → dọn worktree + nhánh (`removeIfDone`, T-146).

Cách thử rẻ trước khi xây: một tuần chọn tay "Worktree: always" cho mỗi chat và nhờ agent push + mở PR trong chat; luồng thấy đúng thì mới làm nút.

Đã xong ở T-166: chat mở lại / fork giữ thẻ gộp; gộp từ chối khi agent đổi nhánh hoặc không còn gì để gộp.
