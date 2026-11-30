---
id: T-093
title: Kiểu trả lời dễ hiểu (output style của Claude) cho terminal và 5ilence
type: feature
status: todo
phase:
area: [core]
size: M
model: opus
model-build:
depends: []
branch:
pr:
created: 2026-11-30
updated: 2026-11-30
---

## Ý bạn

- 👤 **Muốn:** "con người chỉ nắm nhiệm vụ hiểu AI làm gì, nói gì, biết mục đích người dùng và duyệt, còn AI sẽ thực hiện" — câu trả lời phải để người đọc hiểu, không khô khan toàn kỹ thuật
- 👤 **Yêu cầu:** tham khảo repo GitHub, khuyến nghị trên thế giới, tâm lý và giao tiếp người dùng; kiểm lại tiêu chí có đáng tin không trước khi thêm việc
- 🤖 **Đề xuất:** dùng kiểu trả lời (output style) có sẵn của Claude, đặt trong kho cá nhân `~/.silence` thay vì gộp vào kit của repo (T-077), vì cách viết là thói quen của người dùng, dùng cho mọi project
- 👤 **Bác:** bỏ hẳn thuật ngữ — "có thể chứa thuật ngữ, và nên chứa", nhưng kèm giải thích hoặc từ thường trong ngoặc
- 👤 **Chọn:** thêm vào đầu Next với bộ 10 nguyên tắc
- Nguồn: chat đối chiếu chức năng 5ilence với Claude CLI · 2026-11-30

## Mục tiêu

Mọi câu trả lời của Claude (terminal, desktop app, 5ilence) theo một bộ nguyên tắc viết cho người đọc, để user đọc một lần là biết chuyện gì xảy ra, cần làm/quyết gì, rủi ro gì, mà không phải hỏi lại. Một bản duy nhất, có lịch sử sửa, mang sang máy khác được.

## Phạm vi

**Làm:**
1. Viết file output style (tiếng Anh, `keep-coding-instructions: true`) gồm 10 nguyên tắc ở **Thiết kế** và 2–3 ví dụ trước/sau lấy từ câu trả lời thật bị chê khó hiểu.
2. Đặt trong gói cá nhân `~/.silence/plugin/output-styles/` (5ilence đã nạp gói này qua option `plugins`); xét `force-for-plugin`.
3. Bật cho terminal và Claude desktop app: thử cài gói cá nhân vào CLI; không được thì chép sang `~/.claude/output-styles` + `outputStyle` trong `~/.claude/settings.json`.
4. Kiểm 5ilence có nhận style không (SDK nhận `outputStyle` qua `settings`); cần thì nối trong adapter Claude.
5. Thêm mục "cài trên máy mới" vào README của kho `silence-home` (hồ sơ + kiểu trả lời).
6. Dọn trùng: gỡ memory `reply-readability`; sửa Phạm vi của T-077 để trỏ sang style này, chỉ giữ phần riêng của repo (Ý bạn, thẻ `cards.md`, dòng trạng thái).

**Không làm:** sửa `CLAUDE.md`, `AGENTS.md`, skill trong repo (kit đóng băng tới T-033); đổi thẻ `cards.md`.

## Bối cảnh

- Tài liệu output style: [tạo style](https://code.claude.com/docs/en/output-styles#create-a-custom-output-style), [frontmatter](https://code.claude.com/docs/en/output-styles#frontmatter-reference), [bật style](https://code.claude.com/docs/en/output-styles#change-your-output-style), [trong SDK](https://code.claude.com/docs/en/agent-sdk/modifying-system-prompts#activate-an-output-style). Style là lời dặn, không bảo đảm; không áp cho subagent; sửa file thì mở lại terminal.
- Việc trùng một phần: [T-077](T-077-intent-reply-style.md).
- Adapter Claude: [claude-sdk.md](../../docs/adapters/claude-sdk.md) (option `plugins`, `settingSources`).

## Thiết kế

**Đã chốt:** output style trong kho cá nhân, không gộp vào kit repo — áp cho mọi project, nằm trong phần hướng dẫn gốc thay vì lẫn trong CLAUDE.md, không làm kit phình (T-073), đúng luật "Claude có sẵn thì dùng" (ADR 0004).

10 nguyên tắc (độ chắc của bằng chứng trong ngoặc):

1. Viết cho người không thấy những gì AI vừa thấy (mạnh: [curse of knowledge](https://en.wikipedia.org/wiki/Curse_of_knowledge), thí nghiệm gõ nhịp 1990).
2. Câu đầu là kết luận (mạnh: [NN/g đọc hình chữ F](https://www.nngroup.com/articles/F-shaped-pattern-reading-web-content/), [plainlanguage.gov](https://plainlanguage.gov/guidelines/audience)).
3. Mỗi tiêu đề, gạch đầu dòng mở bằng chữ mang thông tin (mạnh: cùng nghiên cứu NN/g, hai chữ đầu dòng được đọc nhiều nhất).
4. Hậu quả và mục đích trước, cơ chế sau (khá: [Microsoft HAX nguyên tắc 11](https://www.microsoft.com/en-us/haxtoolkit/library/example,guideline,pattern/13/all/59/)).
5. Giữ thuật ngữ; lần đầu gặp trong câu trả lời thì kèm giải thích hoặc từ thường trong ngoặc (từ thường trước khi nghĩa đơn giản; thuật ngữ trước khi user sẽ gõ/tra nó); mã việc luôn kèm tên việc. User chọn; [nghiên cứu 2019–2020](https://pubmed.ncbi.nlm.nih.gov/31354058/) thấy định nghĩa không giúp người đọc phổ thông, nên kiểm bằng bước thử.
6. Có ví dụ cụ thể cho ý trừu tượng (khá: [worked-example effect](https://en.wikipedia.org/wiki/Worked-example_effect), bằng chứng từ dạy học).
7. Nói rõ đã kiểm / suy ra / chưa kiểm; câu chữ không chắc hơn bằng chứng (mạnh: [Bansal 2021](https://arxiv.org/abs/2006.14779) — lời giải thích làm người dùng nghe theo AI cả khi sai; [Google PAIR](https://pair.withgoogle.com/chapter/explainability-trust/)).
8. Chia nhỏ, mỗi phần ít ý (khá: [cognitive load](https://education.nsw.gov.au/about-us/education-data-and-research/cese/publications/literature-reviews/cognitive-load-theory.html), danh sách và khoảng trắng giúp tìm và hiểu).
9. Chi tiết kỹ thuật để cuối hoặc khi được hỏi (khá: [NN/g less chat more answer](https://nngroup.com/articles/less-chat-more-answer)).
10. Việc user cần làm hay quyết gom một chỗ, ở cuối (vừa: suy từ cách đọc lướt).

**Cách kiểm độ hiểu:** không dùng công thức đo độ dễ đọc ([ISO 2023 loại bỏ](https://centerforplainlanguage.org/most-readability-formulas-outdated/)); không hỏi "bạn hiểu không" ([AHRQ teach-back](https://www.ahrq.gov/health-literacy/improve/precautions/tool5.html)). Dùng 5 câu trả lời cũ user từng thấy khó hiểu, viết lại bằng style mới; user đọc một lần rồi tự trả lời không nhìn lại: chuyện gì xảy ra? tôi cần làm/quyết gì? rủi ro gì? Đạt khi ≥4/5. Sau đó 2 tuần để ý số lần user phải hỏi lại "nghĩa là gì".

**Giới hạn bằng chứng:** nguồn từ đọc web, truyền thông khoa học, y tế, dạy học — chưa có nghiên cứu riêng về chat với AI lập trình; mới đọc tóm tắt, chưa đọc toàn văn.

## Câu hỏi mở

- [ ] 5ilence có nhận style từ gói cá nhân (`plugins`) không, hay phải truyền `settings.outputStyle` — thử ở bước 4.
- [ ] Cài gói cá nhân vào CLI trên Windows có chạy không, hay phải chép file — thử ở bước 3.
