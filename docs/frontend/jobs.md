---
description: Trang Away jobs (T-280.9) — giao việc vắng mặt, tiến độ, trả lời, làm tiếp, đọc kết quả, lấy về bằng nhánh, mở PR nháp, bỏ việc; cài sandbox, đăng nhập AI; giữ máy thức, câu hỏi khi thoát.
type: spec
code:
  - apps/studio/src/renderer/components/jobs
  - apps/studio/src/renderer/jobs.ts
  - apps/studio/src/renderer/gitPatch.ts
  - apps/studio/src/main/jobWatch.ts
  - apps/studio/src/main/tray.ts
---
# Trang Away jobs

Việc vắng mặt là gì, chạy thế nào, an toàn ra sao: [security/permissions.md](../security/permissions.md) → Việc vắng mặt. RPC `job.*`: [adapters/protocol.md](../adapters/protocol.md). Giao, trả lời, xem, đẩy lên GitHub trên điện thoại và thông báo: [phone.md](phone.md) → Việc vắng mặt, Thông báo; việc giao hay trả lời từ đó có dòng "from the phone" trong hoạt động. File này chỉ nói về màn hình.

## Vào trang

- Dòng **Away jobs** (mặt trăng) trong cột chat, dưới Search, chỉ khi lõi chạy; hoặc Ctrl+K. Ghi `running` khi có việc chạy, `n done` khi có việc đã kết thúc mà chưa mở xem (`localStorage` `silence.jobs.seen`).
- Trang thay khung chat, như Metrics (`App.tsx` → `page`). Chọn chat, New chat hay mở session ngoài thì trang đóng.
- Lần mở đầu: việc đang chạy, không có thì việc kết thúc chưa xem, không có nữa thì form giao việc.
- Trái là việc của **mọi** dự án, phải là form hoặc một việc. Trang hẹp dưới 720px chỉ hiện một trong hai, có nút **All jobs**.

## Giao việc (`JobForm.tsx`)

- Dự án = thư mục đang mở, ghi rõ tên và đường dẫn. **AI** (Claude mặc định, Codex hoặc Antigravity, T-280.5) đứng trên kết quả kiểm vì kiểm phụ thuộc vào nó. Goal, 1–5 tiêu chí (Enter thêm dòng), model và effort của AI đó; đổi AI thì hai ô này về mặc định. Bản nháp giữ **theo thư mục** trong lúc Studio chạy, không theo sang dự án khác.
- `job.check` chạy khi mở form, khi đổi AI, khi cửa sổ được focus lại, sau lần giao bị từ chối, và mỗi 5 giây khi đang bận vì việc khác. Bận vì một việc tạm dừng thì có **Show that job**. Kết quả nằm **trên** ô Goal: lý do chưa giao được, số file chưa commit ở lại, dự án không có lệnh kiểm. AI được chọn chưa cài hoặc chưa đăng nhập trong sandbox, sandbox chưa cài hay hỏng: có nút ngay dưới lý do (mục **Cài sandbox, đăng nhập AI**).
- `job.start` chỉ trả lời khi việc đã chạy, có thể vài phút (cứu file của việc cũ): trạng thái "Starting…" nằm ở `useJobs` trong App nên rời trang vẫn còn.

## Đang chạy

Tên bước, giao từ lúc nào ("started 1h 05m ago", tính cả lúc chờ), tiêu chí theo lần báo cuối của AI, 6 hoạt động gần nhất. Lõi chỉ báo `job.changed` khi đổi bước hay hết một lượt, nên trang hỏi `job.get` mỗi 3 giây khi đang hiện. Không vẽ thanh tiến độ: các bước quay lại khi kiểm đỏ. **Stop…** hỏi xác nhận; việc dừng không chạy tiếp được, phần đã làm thành kết quả chưa xong.

Tên AI đứng cạnh tên dự án ở danh sách và đầu trang; mọi câu nói về nó gọi đúng tên (`jobs.ts` → `jobAi`; việc cũ không ghi thì là Claude).

**Hết hạn mức của AI** (T-280.4): việc vẫn là đang chạy, trạng thái **Usage limit reached** với biểu tượng đứng yên. Khung vàng nói giờ hạn mức có lại, hoặc giờ 5ilence thử lại khi AI không báo (`jobs.ts` → `waitText`; khác ngày thì có thêm ngày). Hạn mức có lại muộn hơn 8 giờ được chờ thì nói cả hai giờ, vì 5ilence vẫn thử mỗi giờ.

**Mất mạng, hoặc AI quá tải hay không trả lời** (T-280.11): cũng là chờ, với trạng thái **No connection** hoặc **… is overloaded** (`wait.why`; không có = hạn mức). Khung vàng nói giờ thử lại, 15 phút một lần. Chung hạn 8 giờ với chờ hạn mức. Lúc đang thử thì trạng thái là **Getting ready**, **AI is working**: AI tự thử một lúc rồi mới chịu thua, nên khung vàng có thể hiện lại.

## Việc tạm dừng (T-280.4)

`needs_you` kèm `paused`: AI hỏi (mục dưới), hạn mức, mạng hay AI không có lại sau 8 giờ chờ, hết đăng nhập AI trong sandbox, lõi khởi động lại lần hai, hoặc không mở lại được hội thoại. File và hội thoại còn trong sandbox nên việc khác chưa giao được.

- Khung trên cùng: vì sao dừng, và làm tiếp được. Dưới nó là phần đã làm được, như một kết quả chưa xong.
- **Continue** (`job.resume`): làm tiếp trong đúng hội thoại cũ; hạn 8 giờ chờ và lần tự làm tiếp tính lại từ đầu, 4 giờ làm thì không. Hết đăng nhập thì đăng nhập lại trong sandbox trước, bằng nút ngay trong khung (mục **Cài sandbox, đăng nhập AI**).
- **End…** (`job.stop`): không làm tiếp nữa, giữ kết quả chưa xong, trả sandbox cho việc khác. **Discard…** bỏ hết. **Create branch…** lấy phần đã làm.
- Không có **Use as new job**: việc mới chưa chạy được. Đang gọi thì các nút mờ ("Continuing…", "Ending…").
- Việc làm tiếp rồi lại kết thúc thì được coi là chưa xem (`useJobs.ts`).

## Cài sandbox, đăng nhập AI (T-286)

`SandboxSetup.tsx`, `useSandbox.ts` (giữ trong App, vì cả hai mất nhiều phút và user rời trang). Lõi làm gì, giữ an toàn ra sao: [security/permissions.md](../security/permissions.md) → Cài và đăng nhập từ Studio. RPC `sandbox.*`: [adapters/protocol.md](../adapters/protocol.md).

- **Nút nào hiện là do lõi:** mỗi lý do của `job.check` có thể kèm `fix`: `install`, `finish` (cài dở), `repair` (hỏng), `sign_in`. Trang không tự đoán. Không có `fix` cho `sandbox_missing` nghĩa là bản 5ilence này không có chương trình cài.
- **Cài:** hộp hỏi nói trước: Windows sẽ xin quyền quản trị, thay đổi gì trên máy, mất bao lâu, chương trình nào. Chỉ sau **Install** mới gọi `sandbox.install`. Rồi: chờ trả lời Windows (chưa có `step`) → từng bước, ổ đang đi qua, số file, thời gian. Không có nút huỷ: phần chạy bằng quyền quản trị không dừng từ đây được. Đóng Studio thì nó vẫn chạy, mở lại thì trang nối tiếp tiến độ.
- **Đăng nhập:** bấm → vài giây sau trang của hãng tự mở trong trình duyệt, một lần, chỉ ở cửa sổ đã bấm; có **Open the page**, **Copy link**, **Cancel**. Không có ô dán mã: AI tự nghe trình duyệt. Quá 10 phút thì dừng. Link không hiện thành chữ trên trang.
- **Xong thì tự kiểm lại** (`job.check`). Hỏng thì lý do đứng cạnh đúng nút đó, làm lại được; user tự huỷ thì không báo gì.
- **Ở việc tạm dừng:** `auth` → nút đăng nhập nằm trong khung, xong thì khung nói đã đăng nhập lại và **Continue** thành nút chính. Tạm dừng vì sandbox (`wall`, `sandbox`), hoặc **Continue** không được → hỏi `sandbox.check`, có nút cài hay sửa.
- Đang cài hay đăng nhập thì không giao, không làm tiếp việc nào được, và ngược lại.

## AI hỏi (T-280.6)

Việc tạm dừng với `reason: "question"`. Khung **The AI asks** có câu hỏi, ô **Your answer** và nút **Answer and continue** (Ctrl+Enter); đầu trang không có **Continue**. Gửi xong thì AI làm tiếp trong đúng hội thoại và thư mục cũ.

- Chữ đang gõ giữ theo việc trong App (`useJobs` → `answers`), nên rời trang không mất; lõi từ chối (vd có chữ giống mật khẩu) thì chữ vẫn còn để sửa.
- Còn dưới 30 phút giờ làm (`left_ms`) thì báo: trả lời không làm mới 4 giờ.
- AI không nói cần gì thì ghi rõ điều đó và chỉ tới lời cuối của nó.
- Việc cũ kết thúc vì câu hỏi (không `paused`) thì vẫn chỉ có **Use as new job**.

## Kết quả (`JobDetail.tsx`)

Việc đã kết thúc tự bị xoá cùng kết quả sau 14 ngày; đầu trang ghi "removed on …" (`expires_at`). Nhánh đã tạo thì ở lại.

Thứ tự: câu kết luận (mỗi `reason` một câu, `jobs.ts` → `jobHeadline`) → câu hỏi của AI nếu có → **Read these files first** (`watch` của `job.get`) → tiêu chí *AI says* cạnh kiểm *5ilence ran* → từng file → lời AI và hoạt động (gập).

- `unchecked` không bao giờ hiện như đã qua. `stale`: lệnh kiểm chạy trước những thay đổi cuối của AI, trang nói rõ chúng không nói gì về kết quả này.
- **Chữ của AI là chữ thường** (`Said`): không Markdown, không link, không ảnh; ký tự ẩn hiện mã. Áp dụng cho tên file, ghi chú, câu hỏi, output.
- **Diff** (`JobDiff.tsx`): lấy từng file bằng `job.diff` khi mở file; 5 file đầu tự mở nếu ngắn. `gitPatch.ts` đọc đúng số dòng ghi ở `@@`; đọc không khớp, hoặc số dòng không bằng số git đếm, thì nói không hiện được, **không bao giờ** hiện một phần như thể đủ. Dòng dài xuống dòng để code giấu sau dấu cách không nằm ngoài màn. Không dùng `parseUnifiedDiffs` (dành cho diff AI gõ trong chat, nó đoán).
- **Create branch…** (`job.branch`): tên điền sẵn `job/<tên việc không dấu>`; nhắc khi có file tự chạy hoặc kết quả chưa xong. Không đổi file hay nhánh đang mở.
- **Use as new job**: việc chưa xong, đúng dự án đang mở → chép goal, tiêu chí và AI vào form.
- **Open draft PR…** (T-280.6): mục dưới.
- **Discard…**: xoá việc và kết quả; nhánh đã tạo, nhánh và PR trên GitHub ở lại. Thư mục dự án không còn thì kết quả nằm lại trong repo, trang ghi tên ref.
- `in_sandbox`: file còn kẹt trong sandbox, có **Drop these files…**. Khi lõi đang lấy ra (`rescuing`) thì không có nút này và Discard bị mờ.

## Đẩy lên GitHub và mở PR nháp (`JobPushDialog.tsx`, T-280.6)

Nút **Open draft PR…** là nút chính của việc đã kết thúc và có kết quả, kể cả kết quả chưa xong. Không có khi việc đang chạy, tạm dừng hay còn file kẹt (kết quả còn đổi được), và khi đã có PR. Lõi làm gì, chặn gì: [security/permissions.md](../security/permissions.md) → Việc vắng mặt.

1. Mở hộp thoại thì gọi `job.push_check`; chưa gửi gì. Đang vướng thì nói vướng gì và cách gỡ, có **Check again**: không có `origin`, không phải GitHub, thiếu `gh` hay chưa đăng nhập, không có quyền, mất mạng.
2. Có chữ giống mật khẩu hay khoá: liệt kê file, dòng, loại (không giá trị), không có nút đẩy.
3. Được thì nói: repo (có nhãn khi **công khai**), nhánh mới, nhánh đích; **commit của user** chưa có trên GitHub sẽ đi cùng, kể tên từng cái; **file tự chạy**; PR hiện thêm bao nhiêu commit đã có trên GitHub; workflow có thể chạy ngay, hook của dự án thì không; chữ của PR (gập, mở sẵn khi repo công khai).
4. **Push and open draft PR** gọi `job.push` với `token` của bản đang xem. Đang đẩy thì không đóng được hộp thoại. Hỏng thì hiện lỗi và xem lại từ đầu.

Xong: dòng xanh có tên nhánh và link **Pull request #n** (mở trình duyệt ngoài). Nhánh đã lên mà chưa có PR (vd GitHub không cho PR nháp ở repo riêng của gói miễn phí): dòng vàng, có link mở trang tạo PR trên GitHub, và nút **Open draft PR…** vẫn còn để thử lại, lần này chỉ mở PR.

## Phần ở main

- **Giữ máy thức** (`jobWatch.ts`): một `powerSaveBlocker` riêng từ lúc có việc chạy tới lúc hết, kể cả lúc chờ hạn mức hay chờ mạng (việc tạm dừng thì không), không theo tuỳ chọn "Keep the computer awake" (tuỳ chọn đó cho chat) và không cần trang đang mở. Màn hình vẫn tắt được.
- **Thoát** (`tray.ts` → `quitPrompt`): `session.running` trả `{ count, jobs }`; câu hỏi gọi việc là "an away job" và nói việc tự làm tiếp ở lần mở 5ilence sau; đã bị cắt một lần rồi thì lần sau nó chờ user.
- Việc kết thúc khi cửa sổ không ở trước: thông báo desktop như "agent xong", theo tuỳ chọn thông báo.

## Kiểm

`e2e/jobs.spec.ts` (câu trả lời `job.*` giả ở main, vì lõi AI giả cố ý từ chối `job.*`; mỗi trạng thái một ảnh trong `test-results/`), `e2e/live/job.spec.ts` (sandbox và Claude thật, chạy tay), `e2e/live/phone-job.spec.ts` (cùng thứ đó, giao từ trang điện thoại).
