---
id: T-160
title: Skill todo: pha design kỹ hơn, ghi ý user, gộp luật viết câu trả lời
type: chore
status: todo
area: [agent-kit]
size: M
model: opus
model-build: sonnet
depends: []
created: 2026-12-28
updated: 2026-12-28
---

## Ý bạn

- 👤 **Hỏi:** "xem các task trong todo có thể gộp lại với nhau được không, để làm tiện hơn, đỡ mất công chia việc"
- 🤖 **Đề xuất:** gộp T-160, T-092, T-077 vì cùng sửa một chỗ; phần nào bị kẹt thì tách ra, không để cả nhóm chờ.
- 👤 **Chọn:** "Gộp cả 9 nhóm" · 2026-12-28

## Mục tiêu

Sửa lời hướng dẫn của skill `todo` và các file cạnh nó trong một PR, user duyệt một lần (`.claude/skills/` thuộc `highRiskPaths`).

## Phạm vi

### T-160

Pha design của skill `todo`: quyết định kiến trúc / bảo mật / khó hoàn tác thì tự chạy phản biện độc lập (subagent chỉ nhận bài toán + dữ kiện, phần "Phản biện độc lập" của `/phan-bien`) trước cổng duyệt, thay vì chờ user bảo "rà lại" nhiều lần (T-152: 3 lần tự rà vẫn sót 2 lỗ, phản biện độc lập tìm ra)

### T-092

Pha design của skill `todo`: việc thêm hoặc đổi tính năng thì tra công cụ đa AI có sẵn (T3 Code, Orca…) và CLI của cả ba hãng (Claude qua `/search-claude`, Codex, agy) trước khi đưa phương án, để không làm lại thứ đã có ([ADR 0007](../../docs/adr/0007-multi-ai-orchestration.md); viết lại 2026-12-03, trước đây đối chiếu danh mục clone desktop)

### T-077

#### Ý bạn

- 👤 **Muốn:** đọc lại task là nhớ vì sao mình đề xuất — tóm đủ ý đã trao đổi, không cần từng chữ
- 👤 **Yêu cầu:** ghi dạng hội thoại 👤/🤖, đầu mỗi lượt có hành động (hỏi, yêu cầu, chọn…), ngoặc kép cho lời mình
- 👤 **Yêu cầu:** câu trả lời của agent có cấu trúc, chia phần, thân thiện, không hàn lâm, không dài dòng, ít icon, ít chi tiết kỹ thuật — để mình chịu đọc và không sót ý quan trọng
- 🤖 **Đề xuất:** làm ngay phần không bị khoá (mẫu task, memory); phần sửa kit để sau đóng băng; ngoặc kép chỉ cho câu nguyên văn
- 👤 **Chọn:** dòng ➡️ **Tiếp:** luôn hiện sau 🏁, kể cả khi bước tiếp chỉ là việc kế trong danh sách
- 👤 **Chọn:** "Sửa ngay bây giờ" phần dòng ➡️, không chờ hết đóng băng; dòng đó "giống như thông báo đã kết thúc task và có thể mở chat mới" · 2026-11-29 → đã làm ở PR `chore/next-line-always`
- Nguồn: chat «Ngữ cảnh task trong todo» (`local_8bcbb06a`) · 2026-11-28

#### Mục tiêu

Phần sửa kit còn lại sau PR #109, #110 (kit đóng băng tới khi T-033 xong). Xong thì: mọi việc mới đều có ý user, câu trả lời agent theo một bộ luật viết chung, và cuối mỗi việc xong luôn biết bước kế.

#### Phạm vi

**Làm:**
- Skill `todo` → **Thêm việc**: bắt điền mục "Ý bạn" (mẫu đã có); việc chỉ một dòng thêm đuôi `· ý: …`.
- Luật viết chung cho mọi câu trả lời đã chuyển sang output style `Readable` (T-093, `~/.silence/plugin/output-styles/readable.md`); memory `reply-readability` đã gỡ. Phần còn lại ở đây chỉ là của repo: bỏ khỏi `cards.md` → **Nguyên tắc viết**, `CLAUDE.md` và `phan-bien` những dòng trùng với style (giữ khung thẻ, icon chú ý, dòng trạng thái); rút gọn đầu ra của `phan-bien`.
- ~~`CLAUDE.md` → **Kết thúc lượt** và `cards.md` → 5: dòng `➡️ **Tiếp:**` luôn có sau `🏁`, không chỉ khi khác mặc định.~~ Đã làm sớm 2026-11-29 (PR `chore/next-line-always`).

**Không làm:** điền lại "Ý bạn" cho việc cũ (tốn usage; chỉ làm khi user nhờ từng việc).

#### Ví dụ mẫu dòng ➡️

Khung: `➡️ **Tiếp (nơi làm, model):** việc bạn cần làm → mã việc: việc đó là gì bằng lời thường, vì sao làm.` Lối rẽ khác chỉ thêm khi thật sự có. Ghép từ mẫu ở `cards.md` → 5 (nơi làm trong nhãn in đậm, mở bằng hành động) và yêu cầu đọc là hiểu (2026-11-28).

Việc kế bình thường:

> 🏁 Đã xong T-031: lõi nhận fs.* và terminal> ➡️ **Tiếp (chat mới, Opus):** gõ `/todo` → T-032: chuyển lịch sử chat, quay lui, rẽ nhánh sang lõi mới, để bỏ được Engine Rust.

Việc kế có điều cần biết, có lối rẽ:

> 🏁 Đã xong T-038: chốt cách Claude trong app chạy giống terminal> ➡️ **Tiếp (chat mới, Opus):** gõ `/todo` → T-006: liệt kê những gì app còn gọi qua Engine Rust cũ, để biết phần nào chuyển sang lõi mới. T-074 vừa hết bị chặn; muốn làm trước thì nói "làm T-074".

Nên làm tiếp ngay ở chat này:

> 🏁 Đã xong: tìm ra vì sao thẻ xin quyền không hiện> ➡️ **Tiếp (chat này):** nói "sửa đi" → sửa lỗi vừa tìm ra, khi còn nhớ rõ nguyên nhân.

Hết việc trong Next:

> 🏁 Đã xong T-035: xoá code Rust cũ> ➡️ **Tiếp (chat mới):** gõ `/todo` → Next đã trống; chọn việc từ Later để làm tiếp.
