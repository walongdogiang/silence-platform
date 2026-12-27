---
id: T-127
title: Hội đồng AI 2 vòng cho quyết định thiết kế
type: feature
status: todo
phase:
area: [core, studio, docs]
size: L
model: opus
model-build:
depends: [T-103.8]
branch:
pr:
created: 2026-12-06
updated: 2026-12-28
---

## Ý bạn

- 👤 **Lo:** một AI chính (vd Claude) đề xuất theo lối mòn của model hãng mình, không tự biết mình sai; dù nghe ý nhiều hãng vẫn có thể bác hết.
- 👤 **Đề xuất:** gom ý các AI thành bản chung rồi lặp tới khi thống nhất; hoặc "phòng họp" cho các AI tự nói chuyện.
- 🤖 **Trả lời:** lặp tới khi thống nhất không tốt hơn bỏ phiếu một lần và xoá mất bất đồng (Choi et al., NeurIPS 2025; Yao et al. 2025); phòng họp tự do dễ neo nhất. Giữ: ý kiến độc lập + phê bình chéo ẩn danh một vòng (như LLM Council của Karpathy), bất đồng lên user, kiểm được thì để thực tế phân xử.
- 👤 **Chọn:** thêm vào Later, làm sau T-103.8 (2026-12-06).
- Nguồn: chat «T-103.8 auto review» · 2026-12-06

## Mục tiêu

Ở quyết định lớn (thiết kế, chọn công nghệ, giải pháp), lấy ý kiến độc lập của Claude, Codex, agy rồi dựng bảng đồng ý / bất đồng để user chọn, sao cho AI chính không neo được ý các AI khác và không gạt im được ý nào.

## Phạm vi

**Làm (thiết kế đã rà 3 vòng với user):**
- Mốc: user nhờ trong chat, hoặc nút "Hỏi hội đồng" trên tin có ≥ 2 phương án. AI chính không tự triệu tập.
- Đề bài do lõi dựng theo khuôn: câu user nhờ (nguyên văn), ràng buộc, danh sách đường dẫn liên quan; cấm kèm phương án; hiện cho user xem. Mỗi AI tự đọc repo (chỉ đọc).
- Vòng 1 độc lập, song song: khuôn cố định (phương án chọn + ≥ 2 phương án khác, giả định, điều khiến đổi ý, độ chắc). AI chính nộp phương án niêm phong trước khi thấy bài khác.
- Vòng 2 phê bình ẩn danh A/B/C, một lần, không yêu cầu thống nhất. Vòng 1 đồng ý hết với độ chắc cao → bỏ vòng 2.
- Lõi dựng bảng (mỗi AI một cột, chép nguyên các trường); AI chính chỉ thêm một dòng khuyến nghị. Kiểm được → làm thử/test; không kiểm được → user chọn.
- Ghi số liệu: AI nào được chọn, AI chính bị bác bao nhiêu lần; nút "quyết định này hoá ra sai" để đánh dấu về sau.

**Không làm:** lặp tới khi thống nhất; phòng họp tự do; AI thứ ba làm trọng tài. Nối vào cổng thiết kế của skill `todo`: phần cuối, xem T-128 ở dưới.

**Giới hạn đã biết:** ẩn danh chỉ giảm một phần (văn phong lộ hãng); điểm mù các hãng trùng nhau một phần.

**Thử rẻ trước khi xây:** chạy tay vòng 1–2 cho 2–3 quyết định; ≥ 2 lần có ý làm đổi quyết định thì đáng xây.

**Đo trước khi làm (2026-12-10):** đếm trong nhật ký audit của lõi (`%LOCALAPPDATA%\silence\core\audit.jsonl`, dòng `"kind":"review.decision"`) bao nhiêu lỗi reviewer báo được writer nhận với test đỏ, so với số bị bác. Ít lỗi thật thì thêm AI vào quyết định chỉ tốn thêm (bài «Unhobbling Agent Harnesses» của Anthropic: lỗi Redundant review steps / Mis-calibrated sub-agents). Ngày 2026-12-10 nhật ký chưa có dòng review nào (review tự động chưa chạy lần nào), nên phải dùng review tự động một thời gian rồi mới đo được.

## Phần gộp từ T-128: gọi hội đồng từ skill todo

User chọn gộp 2026-12-28. Làm sau cùng, khi hội đồng đã chạy.

Skill `todo` gọi "Hội đồng AI" (T-127) ở cổng thiết kế khi có ≥ 2 phương án (làm sau khi hết khoá kit; phát sinh T-103.8)
