# Thẻ trình bày cho user

Dùng khi agent trình bày việc, xin duyệt ở cổng duyệt, review đóng việc, hỏi dọn worktree, hoặc báo xong. Mọi thẻ theo một khung, để user quen một kiểu đọc.

## Nguyên tắc viết

- **Dòng đầu là kết luận**: đọc mỗi dòng đầu cũng biết chuyện gì, cần làm gì.
- **Giọng nghiệp vụ**: như nhân viên báo cáo sếp — chuyện gì, vì sao đáng làm, làm ra sao, tốn bao nhiêu, rủi ro gì, sếp cần quyết gì. Không phải hai dev bàn kỹ thuật: tên hàm, file, cơ chế chỉ nhắc sơ khi cần, có giải thích.
- **Thứ tự mục cố định**: Tóm tắt → mục nội dung → Agent sẽ làm → ⚠️ Lưu ý (nếu có) → Bạn chọn. Không đổi tên mục, không đảo thứ tự.
- **Gạch đầu dòng ngắn**: mỗi mục tối đa 3 gạch, mỗi gạch một dòng, một ý.
- **Không lặp**: ý đã ở mục này thì không nhắc ở mục khác.
- **Không bịa**: thiếu thông tin thì ghi "chưa rõ"; mục không có nội dung thì bỏ hẳn.
- **Từ thường trước, mã sau**: tên file, lệnh chỉ khi user cần dùng.
- **Câu hỏi cuối có lựa chọn đánh số**, để user trả lời một chữ. Thẻ không chờ quyết định thì không có câu hỏi.
- **Icon chú ý**: luật ở `CLAUDE.md` → **Icon chú ý**. Biểu tượng ở tiêu đề thẻ (📋 📝 ✅ 🧹 🏁) giữ nguyên.
- Viết bằng Markdown thật (in đậm, gạch đầu dòng, bảng), không bọc trong khối code.

## Khung chung

```
**[biểu tượng] Loại thẻ · Mã · Tên ngắn**
Một dòng tóm tắt ý chính

**Mục nội dung** (1–5 mục, gạch đầu dòng)

**Agent sẽ làm** (bước đánh số, tối đa 4)

⚠️ **Lưu ý** (nếu có, tối đa 3 dòng)

❓ **Bạn chọn:** 1) … 2) …
```

## 1. Thẻ việc — trình bày việc tiếp theo

Nguồn: Vấn đề và Xong thì ← Mục tiêu, Bối cảnh, Tiêu chí xong (nếu có); Cách giải quyết ← Thiết kế / Kế hoạch; Phạm vi ← Phạm vi; Chi phí và rủi ro ← `size`, `model`/`effort` (skill `todo` → **Model và effort**), `area`, file trong `highRiskPaths` (`.claude/git-policy.json`).

- **Cách giải quyết** nói *cái gì sẽ thay đổi*, mỗi bước một câu đời thường (tối đa 3); **Agent sẽ làm** chỉ nói quy trình (design → cổng duyệt → merge). Việc chưa qua design → ghi "Đề xuất sau pha design: …" bằng hướng đang nghĩ, không bịa bước.

```
**📋 Việc tiếp theo · T-023 · Chống các chat đụng nhau (phần 2)**
Hỏi user trước khi một chat sửa file mà chat khác đang sửa dở.

**Vấn đề**
- Hai chat có thể sửa cùng một file mà không biết nhau.
- T-020 mới chặn commit, chưa chặn sửa file.

**Cách giải quyết**
- Máy ghi lại chat nào đang sửa file nào.
- Chat khác định sửa đúng file đó → Claude Code dừng lại hỏi trước.

**Xong thì**
- Sửa trùng file → Claude Code dừng lại hỏi, có tên chat kia và giờ sửa.

**Phạm vi**
- Làm: cả sửa bằng công cụ lẫn sửa bằng lệnh shell.
- Không làm: chặn hẳn; phát hiện hai file khác nhau mâu thuẫn ý.

**Chi phí và rủi ro**
- Cỡ M, 1–3 phiên. Đề xuất: Opus · high — Code: Opus · medium.
- Sửa settings (rủi ro cao) → user duyệt trước khi merge.

**Agent sẽ làm**
1. Đọc code liên quan, đưa phương án (pha design).
2. Lập kế hoạch và tiêu chí xong → hỏi ở cổng duyệt.
3. User duyệt → tự làm tới merge, báo kết quả.

❓ **Bạn chọn:** 1) Bắt đầu 2) Để sau 3) Xem việc khác
```

Việc tiếp theo là **việc cha** (`reference.md` → **Việc cha / việc con**): tiêu đề thẻ ghi mã con kế tiếp (`T-070.3`), các mục nội dung nói về việc con đó; thêm một mục **Việc con** ngay sau Tóm tắt:

```
**Việc con**
- Tiến độ 2/5; kế tiếp T-070.3 Bật lõi mặc định (Opus · medium).
- Còn lại: T-070.4, T-070.5 (chờ T-070.3).
```

"Bắt đầu" = bắt đầu việc con kế tiếp. Việc cha chưa có danh sách con → thẻ việc như thường, **Agent sẽ làm** bước 1 là tách con (pha design của việc cha).

## 2. Review đóng việc — khi user nói "xong" / "đóng"

Kiểm trước khi viết: tiêu chí đã tick kèm kết quả; bước Kế hoạch chưa tick; thay đổi chưa commit; PR chưa merge; mục Phát sinh. Dòng tóm tắt là kết luận "Nên đóng" hoặc "Chưa nên đóng" kèm lý do chính.

```
**✅ Review đóng việc · T-020 · Chủ worktree theo chat**
Nên đóng: 8/8 tiêu chí đạt, không còn gì dở.

**Tiêu chí**
- ✅ 7 tiêu chí kiểm bằng test (29 pass).
- ✅ User đã kiểm tay: chat B commit bị chặn.

**Còn dở**
- Không.

**Phát sinh (đề xuất thêm vào Later)**
1. Lời báo chặn ghi tên chat và việc đang làm — dễ nhận ra chat chủ.
2. Thử hook khi bật Bypass — chắc không bị lách.

**Agent sẽ làm**
1. Xoá việc khỏi bảng, file vào archive.
2. Thêm các mục Phát sinh user chọn vào Later.
3. Mở PR, merge khi CI xanh.

⚠️ **Lưu ý: rủi ro nếu đóng**
- Chưa thử hook ở chế độ Bypass permissions.

❓ **Bạn chọn:** 1) Đóng + thêm cả hai 2) Đóng, chỉ thêm số … 3) Chưa đóng
```

## 3. Dọn worktree — đầu phiên có thư mục thừa

Điều kiện tự xoá: skill `todo` → **Nguyên tắc** → **Dọn worktree** (`scripts/worktree-clean.mjs` kiểm). Thư mục đạt cả 3 thì agent **tự xoá, không hỏi**, báo một dòng `Đã dọn: todo-owner-msg, 5ilence-wt2 (sạch, đã lên main).` Thẻ dưới chỉ dành cho thư mục **không đạt**, kèm lý do; chỉ xoá đúng thư mục user chọn.

```
**🧹 Dọn worktree · 2 thư mục cần bạn xem**
Đã tự dọn 2 thư mục sạch; 2 thư mục còn thứ chưa lên main.

| # | Thư mục | Tình trạng | Đánh giá |
|---|---|---|---|
| 1 | `5ilence-wip` | 3 file chưa commit, chưa rõ nguồn | ⚠️ Giữ, bạn xem trước |
| 2 | `T-031` | 2 commit chưa lên main, không chat nào giữ | ⚠️ Giữ, hoặc mở PR / bỏ |

**Agent sẽ làm**
1. Xoá đúng các thư mục bạn chọn.
2. Kiểm lại `git worktree list`, báo kết quả.

❓ **Bạn chọn:** 1) Giữ hết 2) Xoá số …
```

## 4. Báo xong — tin cuối mỗi việc

Không có câu hỏi, trừ khi có Phát sinh chờ user chọn thêm vào Later. Mục rỗng thì bỏ.

```
**🏁 Đã xong · T-xxx · Tên việc**
Đã merge PR #n.

**Phát sinh (đề xuất thêm vào Later)**
1. … — vì sao

⚠️ **Lưu ý**
- Chưa kiểm: …

👉 **Bạn làm**
- Pull thư mục chính (hook / settings / skill vừa đổi): `git -C <thư mục chính> pull --ff-only`
- Kiểm tay: …

❓ **Bạn chọn:** 1) Thêm cả 2) Thêm số … 3) Không thêm
```

## 5. Dòng trạng thái — cuối mỗi lượt có làm việc

Mẫu cho luật `CLAUDE.md` → **Kết thúc lượt** (vị trí, điều kiện từng loại, dòng ➡️ sau 🏁 đều ở đó). Thẻ 4 đã mở bằng 🏁 thì không cần thêm dòng này.

```
🏁 Đã xong T-072: PR #97 đã merge.
➡️ **Tiếp (chat mới, Opus · high):** gõ `/todo` → T-039: đánh mã việc con, cần lập kế hoạch ở mức cao vì nhiều chat cùng ghi một sổ.
⏳ Đang dở T-072: 2/3 tiêu chí · bước kế: chờ CI của PR #97 rồi merge.
⛔ Chờ bạn T-072: duyệt merge PR #97 (đụng CLAUDE.md)?
```

- `n/m` đếm ô đã tick trong **Tiêu chí xong** của file việc (dòng `(CI)` đạt khi `ci-ok` xanh), không ước lượng.

## 6. Cổng duyệt — xin duyệt một lần trước khi code

Nguồn: skill `todo` → **Vòng đời và cổng duyệt**. Tóm tắt là phương án đã chọn; Cách giải quyết ← Thiết kế/Kế hoạch bằng lời thường (chi tiết kỹ thuật nằm trong file việc, không chép vào thẻ); Xong thì ← Tiêu chí xong. Còn phương án a/b/c thì thêm mục **Phương án** trước Cách giải quyết, khuyến nghị đứng đầu.

**Khuyến nghị** luôn đứng đầu thẻ: agent hiểu việc hơn user nên phải nói user nên chọn gì, không để user tự chấm kế hoạch. User chỉ cần xét hai điều: kết quả có đúng ý không, điều tệ nhất có chấp nhận được không.
- Chọn một: **Duyệt** / **Sửa trước đã** (nói sửa gì) / **Chưa nên làm** (nói vì sao); kèm độ chắc cao, vừa hoặc thấp. Kế hoạch còn lỗi nặng chưa xử lý thì không được ghi Duyệt.
- **Mức kiểm:** mức nào, vì sao, đã ai rà và ra mấy lỗi. Chưa có AI riêng rà thì ghi "tự rà".
- **Xong thì bạn thấy:** điều user thấy hoặc làm được, không phải tên hàm hay file.
- **Điều tệ nhất:** hậu quả bằng lời thường, đã chặn bằng gì, hoàn tác được không. Nới quyền, xoá dữ liệu thì phải nói ở đây.
- **Chưa chắc:** bắt buộc, nêu giả định chưa kiểm. Thật sự không có thì ghi đã kiểm những gì.
- **Chỉ bạn quyết được:** câu hỏi về sản phẩm hay rủi ro, mỗi câu kèm lựa chọn agent khuyên. Không có thì bỏ dòng này. Không hỏi về code.

```
**📝 Cổng duyệt · T-023 · Chống các chat đụng nhau (phần 2)**
Đề xuất: hỏi trước khi một chat sửa file chat khác đang sửa dở; không chặn hẳn.

**Khuyến nghị: Duyệt** · độ chắc: cao
- **Mức kiểm:** Rủi ro, vì sửa phần phối hợp các chat. Một AI riêng đã phản biện: 3 lỗi, sửa cả 3.
- **Xong thì bạn thấy:** thẻ hỏi có tên chat kia trước khi file bị ghi đè.
- **Điều tệ nhất:** hỏi quá nhiều khi hai chat cùng sửa một file; tắt được trong Settings.
- **Chưa chắc:** file sửa bằng lệnh terminal có thể không bị phát hiện.
- **Chỉ bạn quyết được:** chat kia im bao lâu thì thôi hỏi? Khuyên: 2 giờ.

**Cách giải quyết**
- Mỗi lần sửa file, máy ghi lại chat nào sửa.
- Chat thứ hai định sửa cùng file → dừng lại hỏi, có tên chat kia.

**Xong thì**
- 4 tiêu chí, kiểm bằng test; 1 tiêu chí bạn tự thử trên app.

**Chi phí và rủi ro**
- Code: Opus · medium, khoảng 1 phiên.
- Đụng settings (rủi ro cao): agent vẫn tự merge sau khi bạn duyệt ở đây.

**Agent sẽ làm**
1. Code theo kế hoạch trong file việc, chạy kiểm.
2. Mở PR, merge khi CI xanh, báo kết quả.

❓ **Bạn chọn:** 1) Duyệt 2) Sửa kế hoạch (nói chỗ cần sửa) 3) Dừng
```
