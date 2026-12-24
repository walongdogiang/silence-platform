---
description: Trang Away jobs (T-280.9) — giao việc vắng mặt, xem tiến độ, chờ hạn mức hay mạng, làm tiếp việc tạm dừng, dừng, đọc kết quả từng file, lấy về bằng nhánh, bỏ việc; giữ máy thức, câu hỏi khi thoát.
type: spec
code:
  - apps/studio/src/renderer/components/jobs
  - apps/studio/src/renderer/jobs.ts
  - apps/studio/src/renderer/gitPatch.ts
  - apps/studio/src/main/jobWatch.ts
  - apps/studio/src/main/tray.ts
---
# Trang Away jobs

Việc vắng mặt là gì, chạy thế nào, an toàn ra sao: [security/permissions.md](../security/permissions.md) → Việc vắng mặt. RPC `job.*`: [adapters/protocol.md](../adapters/protocol.md). Xem trên điện thoại và thông báo: [phone.md](phone.md) → Việc vắng mặt, Thông báo. File này chỉ nói về màn hình.

## Vào trang

- Nút mặt trăng ở TitleBar (cạnh Metrics) và View → **Away Jobs**, chỉ khi lõi chạy. Nút màu `--info` khi có việc chạy; có chấm khi có việc đã kết thúc mà chưa mở xem (`localStorage` `silence.jobs.seen`).
- Trang thay khung chat, như Metrics (`App.tsx` → `page`). Chọn chat, New chat hay mở session ngoài thì trang đóng.
- Lần mở đầu: việc đang chạy, không có thì việc kết thúc chưa xem, không có nữa thì form giao việc.
- Trái là việc của **mọi** dự án, phải là form hoặc một việc. Trang hẹp dưới 720px chỉ hiện một trong hai, có nút **All jobs**.

## Giao việc (`JobForm.tsx`)

- Dự án = thư mục đang mở, ghi rõ tên và đường dẫn. Goal, 1–5 tiêu chí (Enter thêm dòng), model và effort của Claude. Bản nháp giữ **theo thư mục** trong lúc Studio chạy, không theo sang dự án khác.
- `job.check` chạy khi mở form, khi cửa sổ được focus lại, sau lần giao bị từ chối, và mỗi 5 giây khi đang bận vì việc khác. Bận vì một việc tạm dừng thì có **Show that job**. Kết quả nằm **trên** ô Goal: lý do chưa giao được, số file chưa commit ở lại, dự án không có lệnh kiểm.
- `job.start` chỉ trả lời khi việc đã chạy, có thể vài phút (cứu file của việc cũ): trạng thái "Starting…" nằm ở `useJobs` trong App nên rời trang vẫn còn.

## Đang chạy

Tên bước, giao từ lúc nào ("started 1h 05m ago", tính cả lúc chờ), tiêu chí theo lần báo cuối của AI, 6 hoạt động gần nhất. Lõi chỉ báo `job.changed` khi đổi bước hay hết một lượt, nên trang hỏi `job.get` mỗi 3 giây khi đang hiện. Không vẽ thanh tiến độ: các bước quay lại khi kiểm đỏ. **Stop…** hỏi xác nhận; việc dừng không chạy tiếp được, phần đã làm thành kết quả chưa xong.

**Hết hạn mức của Claude** (T-280.4): việc vẫn là đang chạy, trạng thái **Usage limit reached** với biểu tượng đứng yên. Khung vàng nói giờ hạn mức có lại, hoặc giờ 5ilence thử lại khi Claude không báo (`jobs.ts` → `waitText`; khác ngày thì có thêm ngày). Hạn mức có lại muộn hơn 8 giờ được chờ thì nói cả hai giờ, vì 5ilence vẫn thử mỗi giờ.

**Mất mạng, hoặc Claude quá tải hay không trả lời** (T-280.11): cũng là chờ, với trạng thái **No connection** hoặc **Claude is overloaded** (`wait.why`; không có = hạn mức). Khung vàng nói giờ thử lại, 15 phút một lần. Chung hạn 8 giờ với chờ hạn mức. Lúc đang thử thì trạng thái là **Getting ready**, **AI is working**: Claude tự thử vài phút rồi mới chịu thua, nên khung vàng có thể hiện lại.

## Việc tạm dừng (T-280.4)

`needs_you` kèm `paused`: hạn mức, mạng hay Claude không có lại sau 8 giờ chờ, hết đăng nhập Claude trong sandbox, lõi khởi động lại lần hai, hoặc không mở lại được hội thoại. File và hội thoại còn trong sandbox nên việc khác chưa giao được.

- Khung trên cùng: vì sao dừng, và làm tiếp được. Dưới nó là phần đã làm được, như một kết quả chưa xong.
- **Continue** (`job.resume`): làm tiếp trong đúng hội thoại cũ; hạn 8 giờ chờ và lần tự làm tiếp tính lại từ đầu, 4 giờ làm thì không. Hết đăng nhập thì phải đăng nhập lại trong sandbox trước; chưa có nút, chạy `node native/sandbox/trial/cli.mjs claude auth login` (T-286).
- **End…** (`job.stop`): không làm tiếp nữa, giữ kết quả chưa xong, trả sandbox cho việc khác. **Discard…** bỏ hết. **Create branch…** lấy phần đã làm.
- Không có **Use as new job**: việc mới chưa chạy được. Đang gọi thì các nút mờ ("Continuing…", "Ending…").
- Việc làm tiếp rồi lại kết thúc thì được coi là chưa xem (`useJobs.ts`).

## Kết quả (`JobDetail.tsx`)

Việc đã kết thúc tự bị xoá cùng kết quả sau 14 ngày; đầu trang ghi "removed on …" (`expires_at`). Nhánh đã tạo thì ở lại.

Thứ tự: câu kết luận (mỗi `reason` một câu, `jobs.ts` → `jobHeadline`) → câu hỏi của AI nếu có → **Read these files first** (`watch` của `job.get`) → tiêu chí *AI says* cạnh kiểm *5ilence ran* → từng file → lời AI và hoạt động (gập).

- `unchecked` không bao giờ hiện như đã qua. `stale`: lệnh kiểm chạy trước những thay đổi cuối của AI, trang nói rõ chúng không nói gì về kết quả này.
- **Chữ của AI là chữ thường** (`Said`): không Markdown, không link, không ảnh; ký tự ẩn hiện mã. Áp dụng cho tên file, ghi chú, câu hỏi, output.
- **Diff** (`JobDiff.tsx`): lấy từng file bằng `job.diff` khi mở file; 5 file đầu tự mở nếu ngắn. `gitPatch.ts` đọc đúng số dòng ghi ở `@@`; đọc không khớp, hoặc số dòng không bằng số git đếm, thì nói không hiện được, **không bao giờ** hiện một phần như thể đủ. Dòng dài xuống dòng để code giấu sau dấu cách không nằm ngoài màn. Không dùng `parseUnifiedDiffs` (dành cho diff AI gõ trong chat, nó đoán).
- **Create branch…** (`job.branch`): tên điền sẵn `job/<tên việc không dấu>`; nhắc khi có file tự chạy hoặc kết quả chưa xong. Không đổi file hay nhánh đang mở.
- **Use as new job**: việc chưa xong, đúng dự án đang mở → chép goal và tiêu chí vào form (trả lời để chạy tiếp là T-280.6).
- **Discard…**: xoá việc và kết quả; nhánh đã tạo ở lại. Thư mục dự án không còn thì kết quả nằm lại trong repo, trang ghi tên ref.
- `in_sandbox`: file còn kẹt trong sandbox, có **Drop these files…**. Khi lõi đang lấy ra (`rescuing`) thì không có nút này và Discard bị mờ.

## Phần ở main

- **Giữ máy thức** (`jobWatch.ts`): một `powerSaveBlocker` riêng từ lúc có việc chạy tới lúc hết, kể cả lúc chờ hạn mức hay chờ mạng (việc tạm dừng thì không), không theo tuỳ chọn "Keep the computer awake" (tuỳ chọn đó cho chat) và không cần trang đang mở. Màn hình vẫn tắt được.
- **Thoát** (`tray.ts` → `quitPrompt`): `session.running` trả `{ count, jobs }`; câu hỏi gọi việc là "an away job" và nói việc tự làm tiếp ở lần mở 5ilence sau; đã bị cắt một lần rồi thì lần sau nó chờ user.
- Việc kết thúc khi cửa sổ không ở trước: thông báo desktop như "agent xong", theo tuỳ chọn thông báo.

## Kiểm

`e2e/jobs.spec.ts` (câu trả lời `job.*` giả ở main, vì lõi AI giả cố ý từ chối `job.*`; mỗi trạng thái một ảnh trong `test-results/`), `e2e/live/job.spec.ts` (sandbox và Claude thật, chạy tay).
