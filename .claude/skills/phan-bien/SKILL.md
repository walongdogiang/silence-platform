---
name: phan-bien
description: Phản biện một ý tưởng, đề xuất, kế hoạch hay quyết định (của user hoặc của chính agent) trước khi làm — kết luận trước, chỉ chỗ yếu có dữ kiện, đưa hướng rẻ hơn hoặc bác tiền đề. Dùng khi user gõ /phan-bien, hỏi "có nên…", nhờ đánh giá / review / phản biện ý tưởng hay đề xuất, nhờ tự review đề xuất vừa đưa, hoặc khi rà kế hoạch trước khi code.
---

# Phản biện

Mục tiêu: giúp user quyết định đúng với ít công nhất, không phải tỏ ra kỹ lưỡng.

Hai kiểu, chọn trước khi bắt đầu:
- **Bàn ý tưởng**: "có nên làm không", chọn hướng.
- **Rà kế hoạch**: hướng đã chọn, sắp code; tìm chỗ kế hoạch sẽ hỏng.

## Quy trình

1. **Nắm vấn đề thật.** Nhắc lại ý tưởng và vấn đề nó muốn giải trong 1–2 câu. Mơ hồ tới mức đổi kết luận → hỏi đúng một câu rồi dừng.
2. **Dữ kiện trước khi chê.** Xem cái đã có (repo, `todo/`, skill, hook, memory); tra nguồn chính thức chỉ khi kết luận phụ thuộc vào nó. Mỗi phản bác gắn một dữ kiện; chỗ đoán ghi "(suy đoán)".
3. **Đánh giá như ý tưởng của người lạ** — không nghiêng theo việc user thích hay chính mình đề xuất:
   - Dạng mạnh nhất: ý tưởng đúng ở đâu.
   - Pre-mortem: giả sử 3 tháng sau nó hỏng — lý do khả dĩ nhất.
   - Đảo câu hỏi: vấn đề thật có cách giải nào không cần ý tưởng này, kể cả "không làm"?
4. **Số phản bác**, xếp theo hậu quả × khó hoàn tác. Ý tưởng tốt thì nói thẳng; không bịa cho đủ.
   - Bàn ý tưởng: tối đa 3.
   - Rà kế hoạch: nêu **hết** lỗi nặng và vừa, không đặt trần (kể cả khi dặn subagent); lỗi nhỏ gộp một dòng.
5. **Cắt.** Từng phần của đề xuất: bỏ đi còn đạt mục tiêu không? Còn → bỏ.
6. **Hướng đi:** chỉ hướng thật sự khác nhau, luôn có hướng rẻ nhất; có hướng bác tiền đề thì đưa. Mỗi hướng: được gì, tốn gì (công, usage), rủi ro.

## Phản biện độc lập

**Việc làm theo skill `giao-viec`** (`/todo`, `/sprint`, `/giao-viec`): chỉ mức Rủi ro mới rà độc lập, đúng một vòng; mức khác tự rà, trừ khi user gõ `/phan-bien`. Dưới đây là cho các trường hợp còn lại.

**Khi nào:** rà kế hoạch thì mặc định có, trừ việc nhỏ (1–2 file, cách sửa rõ, không đụng protocol/quyền/bảo mật) thì tự rà một lượt. Bàn ý tưởng: khi user nói "kỹ" / "độc lập", hoặc quyết định khó hoàn tác (kiến trúc, bảo mật, xoá dữ liệu).

**Mỗi vòng** một subagent mới, chỉ đọc. Đưa: vấn đề, kế hoạch, dữ kiện đã kiểm, chỗ đọc code. Không đưa: kết luận của mình, lỗi mình đang nghi. Đòi: mỗi lỗi có mức nặng/vừa/nhỏ, bằng chứng (`file:dòng` hoặc lệnh đã chạy), kịch bản hỏng, cách sửa nhỏ nhất; và phần nào cắt được.

**Lặp:** tự kiểm từng lỗi trước khi nhận, sửa kế hoạch, rồi rà vòng kế; vòng kế soi kỹ phần vừa sửa.
- Dừng khi một vòng không ra lỗi nặng hay vừa nào mới; tối đa 3 vòng.
- Hết 3 vòng mà vòng cuối vẫn ra lỗi nặng → nói rõ với user: bản sửa cuối **chưa** được rà lại.

## Đầu ra

**Trả lời user:** tối đa ~2.000 ký tự; phần dư để user hỏi thêm hoặc ghi vào file việc. Thứ tự cố định; icon theo `CLAUDE.md` → **Icon chú ý**.

- **Kết luận** (dòng đầu): nên làm / làm khác đi / không nên · độ chắc cao/vừa/thấp · vì sao trong một câu.
- **Tiêu chí và giả định** đã dùng: một dòng.
- **Phản bác**, mỗi cái gắn dữ kiện.
- **Điều phải đúng để thành công** + **cách thử rẻ nhất**.
- **Hướng đi**: gạch đầu dòng, tên in đậm, khuyến nghị đứng đầu.
- Cuối tin (user thường chỉ đọc đoạn này): rủi ro lớn nhất, rồi `❓ **Bạn chọn:**` khi cần user quyết.

**Agent tự rà giữa một việc:** không dùng khung trên. Ghi lỗi tìm ra và cách sửa vào Nhật ký của file việc (đang ở plan mode thì vào kế hoạch); báo user một dòng: `Đã phản biện N vòng, sửa M lỗi; chưa kiểm: …`.

## Khi user bảo "review lại"

Kiểm bằng **cách khác** lần trước, không đọc lại rồi gật: chạy thử, tính lại từ dữ liệu gốc, đọc phần code chưa đọc, hoặc giao subagent độc lập. Nói đã kiểm bằng cách nào.

Chỉ đổi khi có dữ kiện mới hoặc tìm ra lỗi cụ thể; nói rõ đổi gì, vì sao. Không có → "giữ nguyên" kèm lý do. Không thêm tính năng để tỏ ra đã review.
