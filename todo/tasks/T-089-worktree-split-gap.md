---
id: T-089
title: Luồng giao code của chat: worktree riêng ngay khi mở chat (cài thư viện khi cần, tự dọn) → nút Push + mở PR (hoặc gộp ở máy khi repo không có remote) → theo dõi CI → merge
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
updated: 2027-01-02
---

## Ý bạn

- 👤 **Hỏi:** chat A đang sửa dở một file, mở chat B cũng sửa file đó, sao B không được tạo worktree riêng? Claude desktop / CLI xử lý sao, có tận dụng được gì từ CLI không?
- 🤖 **Trả lời:** luật tách của lõi (1.11) chỉ đếm chat đang mở trong lần chạy này; tắt app thì lõi quên A nên B làm thẳng thư mục chính, chồng lên phần dở của A. Desktop và CLI không tự đoán: người dùng chọn worktree lúc mở chat (`claude -w`), và Claude nhớ chat nào thuộc worktree nào khi resume.
- 👤 **Chọn:** thêm vào Later, bước 1 nghiên cứu SDK, bước 2 vá lỗ hổng.
- Nguồn: chat làm T-032.2 · 2026-11-30

- 👤 **Chọn (2026-12-09, chat T-166):** viết lại việc này theo một luồng duy nhất do lõi quản lý (phản biện: dòng nhắc PR trên thẻ gộp là vá sai tầng; luật tách "auto" là gốc sinh lỗi). Nguồn: chat làm T-166.

- 👤 **Chọn (2027-01-02):** lúc nào tách worktree, đặt ở đâu, tên gì chuyển sang [T-435](T-435-worktree-by-project-rules/README.md); **bước 1 dưới đây không còn áp dụng**, các bước 2–6 giữ nguyên.

## Mục tiêu

Code của mỗi chat đi tới `main` theo một luồng rõ, không đè lên chat khác: **chat → worktree riêng → nút giao code đúng theo repo → theo dõi CI → merge → dọn worktree**. Không còn đoán lúc nào tách, không cần chữ nhắc. `model: opus` vì là thiết kế lại luồng worktree.

## Phạm vi

`size: L` → khi bắt đầu thì tách việc con (skill `todo` → Việc cha / việc con). Thứ tự đề xuất:

1. **Worktree riêng ngay khi mở chat** (user chốt 2026-12-09, chat T-166). Mọi chat trong repo git có worktree riêng từ lượt đầu, kể cả chat chỉ hỏi; không bao giờ chuyển chat sang worktree giữa chừng (đổi thư mục của CLI đang chạy = mở phiên mới, chép hội thoại, dễ mất ngữ cảnh; chat có hai giai đoạn làm khó mở lại / fork / rewind). Bỏ đoán "auto" (lỗ đã biết: A rảnh lúc B mở, sau đó A chạy lại → hai chat sửa chung thư mục). Lựa chọn "never" theo từng chat vẫn giữ; cài đặt mặc định lưu được. Đo trên repo 5ilence: `git worktree add` ~0,7 s, ~5,6 MB (614 file), không chép lịch sử git. Nghiên cứu trước: Agent SDK có tuỳ chọn như `claude -w` không (đã tra 2026-11-30: CLI có `--worktree`, tool `EnterWorktree` adapter đang chặn, [đối chiếu](../../docs/adapters/desktop-parity.md)); lõi vẫn quản lý worktree cho mọi CLI (ADR 0007).
   - Đã cân nhắc, bỏ: tạo worktree khi agent bắt đầu sửa (lõi bắt được lệnh sửa đầu tiên ở bước duyệt quyền, nhưng phải chặn lệnh, dừng lượt, mở lại CLI trong worktree và chạy lại lượt); tạo theo chế độ (Ask không tạo, lượt đầu ở chế độ sửa thì tạo rồi chuyển CLI).
2. **Mang file sửa dở sang.** Worktree tạo từ commit mới nhất nên không có file đang sửa dở ở thư mục chính → chat hỏi về chúng sẽ thấy bản cũ. Lúc tạo: chép phần sửa dở sang worktree (như Codex), hoặc ít nhất banner báo "thư mục chính có N file sửa dở, chưa có trong worktree này". Chọn cách ở design.
3. **Cài thư viện khi cần.** Worktree mới không có `node_modules`/bản build (`createWorktree` không chép gì; ~50 s `pnpm install` ở repo này). Không cài lúc tạo: chạy bước chuẩn bị (lệnh cài theo lockfile, cấu hình được theo repo) lần đầu agent sắp chạy build/test/lệnh cần thư viện hoặc lượt đầu có sửa file; báo "Đang chuẩn bị worktree…"; hỏng thì báo, chat vẫn dùng được. Chat chỉ hỏi không bao giờ phải cài.
4. **Tự dọn worktree rỗng.** Đóng hoặc xoá chat mà worktree không có thay đổi → xoá worktree + nhánh chạy nền (~6 s trên Windows), dùng `removeIfDone` (T-146). Lúc khởi động lõi: quét worktree 5ilence, cái rỗng và không chat nào dùng thì xoá, còn thay đổi thì giữ và báo như T-146.
5. **Một nút chính trên thẻ, theo repo.** Repo có remote → **Push và mở PR** (lõi commit, push nhánh, `gh pr create`; push là thao tác ra ngoài: bấm nút = đồng ý lần đó, ghi audit; thiếu `gh`/chưa đăng nhập thì nói cần làm gì). "Gộp ở máy" vào menu phụ. Repo không có remote → **Gộp vào <base>** như hiện nay. Kiểm nhánh worktree như `mergeWorktree` (T-166) trước khi push.
   - **Đã chuyển sang T-372.6 (2026-12-27).** Số dòng đã đổi khi chat chưa có PR (từ T-351): mục Changes của khối chat đang mở hiện `+n −m` cạnh nút này, lấy từ cùng số liệu với thẻ gộp (`worktrees.ts`). Chỉ hiện khi chat có worktree riêng; chat dùng chung thư mục thì đếm lẫn phần của user và chat khác nên không hiện.
6. **Sau khi có PR:** nối vào theo dõi PR + Auto-fix + merge khi CI xanh ([ADR 0003](../../docs/adr/0003-pr-watch.md), [spec](../../docs/pr-watch.md)); PR đã merge → dọn worktree + nhánh (`removeIfDone`, T-146).

Cách thử rẻ trước khi xây: một tuần chọn tay "Worktree: always" cho mỗi chat và nhờ agent push + mở PR trong chat; luồng thấy đúng thì mới làm nút.

Đã xong ở T-166: chat mở lại / fork giữ thẻ gộp; gộp từ chối khi agent đổi nhánh hoặc không còn gì để gộp.

## Phần gộp từ T-009: theo dõi PR và tự sửa

User chọn gộp 2026-12-28. Đây là chi tiết của bước 6; khi bắt đầu thì là một việc con riêng.

3.1 Theo dõi PR và tự sửa trên lõi mới ([ADR 0003](../../docs/adr/0003-pr-watch.md), [spec](../../docs/pr-watch.md)); việc sửa giao được cho CLI bất kỳ qua `delegate` ([ADR 0007](../../docs/adr/0007-multi-ai-orchestration.md)); Claude CLI có `/ship`, `/steward` nhưng không theo dõi được trên Windows native
