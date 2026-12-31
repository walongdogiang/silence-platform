---
name: diagnosing-bugs
description: Tìm nguyên nhân một lỗi khó trước khi sửa — dựng một lệnh làm lỗi hiện ra, thu nhỏ, thử từng giả thuyết, rồi mới sửa. Dùng khi lỗi chưa rõ nguyên nhân, test đỏ thất thường, app chậm đi, đã sửa một lần mà lỗi còn, hoặc user gõ /diagnosing-bugs. Không dùng khi thông báo lỗi đã chỉ đúng dòng sai (gõ nhầm, lỗi kiểu, test đỏ do chính thay đổi vừa viết).
argument-hint: "[T-xxx | mô tả lỗi]"
---

# Tìm nguyên nhân lỗi

Lỗi: $ARGUMENTS

Skill này chỉ lo **tìm nguyên nhân và chứng minh đã sửa đúng**. Vòng đời việc theo `todo`, mức kiểm và effort theo `giao-viec`, git theo `task-git`. Được nhờ tìm nguyên nhân thôi thì dừng sau bước 4 và báo, không sửa.

## 1. Có một lệnh làm lỗi hiện ra

Bước quan trọng nhất. Chưa có lệnh đã chạy và đã thấy **đỏ đúng triệu chứng user kể** thì chưa kết luận nguyên nhân, chưa sửa. Đọc code để biết dựng lệnh thế nào thì được.

Chọn cách đầu tiên chạm tới lỗi:

| Lỗi ở đâu | Lệnh |
|---|---|
| Lõi | Một test: `pnpm --filter @silence/core exec vitest run <file> -t "<tên>"` |
| Logic của Studio | Một test: `pnpm --filter @silence/studio exec vitest run <file> -t "<tên>"` |
| Màn hình, hoặc giữa Studio và lõi | Playwright với AI giả: `pnpm --filter @silence/studio test:e2e <tên>.spec.ts`; thiếu kịch bản thì thêm vào `fakeClaude.ts` (`docs/testing-e2e.md`) |
| Chỉ có với CLI thật | Ghi lại tin CLI gửi rồi phát lại trong test của adapter; `*.live.test.ts` tốn hạn mức, chỉ chạy khi không còn cách khác |
| Trước chạy đúng, nay hỏng | `git bisect run <lệnh>` trong worktree của việc |

Lệnh tốt: kiểm đúng triệu chứng (không chỉ "không báo lỗi"), mỗi lần cùng kết quả, chạy vài giây, không cần người bấm.

**Dấu vết của lỗi đã xảy ra** nằm ở `%LOCALAPPDATA%\silence\core` (hoặc `SILENCE_CORE_DATA`): `chats/<id>/chat.jsonl` là hội thoại, `sessions/<id>/events.jsonl` là việc lõi làm quanh chat, `audit.jsonl` là quyết định quyền. Đây là dữ liệu thật của user: chỉ đọc, chỉ mở chat có lỗi, không thử lỗi trên đó. Repo công khai nên không chép nội dung chat, đường dẫn riêng hay bí mật vào test, commit, PR; dựng dữ liệu giả cùng hình dạng.

**Không dựng được lệnh** → nói rõ đã thử gì và cần gì: một lần xảy ra nữa kèm giờ, ảnh chụp, hay được thêm log tạm. Vẫn phải sửa theo suy luận thì ghi "chưa tái hiện được" trong PR và tin cuối.

### Lỗi thất thường

Mục tiêu là làm lỗi hay xảy ra hơn, đo bằng tỉ lệ (`hỏng 9/10`), không phải một lần đỏ.
- Playwright: thêm `--repeat-each=10`. Test vitest: chạy lặp nhiều lần và đếm.
- Vẫn hiếm thì ép điều kiện đang nghi: rút thời gian chờ về 0, làm chậm một bên, đường dẫn dài, chạy song song. Tải CPU không thay được tải đĩa và git (T-197). Ép tải thì ngắn và ít luồng: máy còn chat khác chạy.
- **Chạy lại thấy xanh không phải là đã sửa.** Tăng timeout chỉ đúng khi đã đo thấy việc đó thật sự cần lâu hơn.

### App chậm đi

Đo trước: số mili giây của bản đang chậm và bản làm mốc, cùng dữ liệu, vài lần. Tìm phần tốn nhất bằng số đo rồi mới sửa.

## 2. Thu nhỏ

Bớt từng thứ một (dữ liệu, bước, cấu hình), chạy lại sau mỗi lần. Còn đỏ thì bỏ hẳn. Dừng khi bỏ thêm thứ gì cũng thành xanh. Phần còn lại sẽ là test giữ lỗi không quay lại.

## 3. Giả thuyết

Viết 3–5 giả thuyết, xếp theo khả năng, trước khi thử cái nào. Mỗi cái phải đoán trước được kết quả: "Nếu do X thì đổi Y sẽ hết lỗi". Không đoán được thì bỏ.

- Tra lần sửa cũ của chỗ đó: `todo` → **Tra việc cũ**.
- Chỗ hay hỏng ở repo này: hai bên làm cùng lúc hoặc tin đến sai thứ tự (Studio, lõi, CLI); Windows khoá file đang mở; số tiến trình được Windows cấp lại; test chờ cứng vài mili giây; `packages/core/dist` cũ vì chưa build lại lõi.
- Không dừng để chờ user chọn giả thuyết. Chỉ hỏi điều user biết mà máy không biết, vd "lúc đó có mở hai cửa sổ không?".

## 4. Thử từng cái

- Mỗi lần đổi **một** thứ, để trả lời một giả thuyết. Ghi kết quả, kể cả khi sai.
- Log tạm có chung một nhãn, vd `[DEBUG-a4f2]`, để cuối cùng xoá bằng một lần tìm. Xem log khi chạy Playwright: `E2E_DEBUG=1`.
- Thay đổi không làm hết lỗi thì **gỡ ra** trước khi thử cái kế, dù nó trông hợp lý.
- Xong khi giải thích được trọn chuỗi từ nguyên nhân tới điều user thấy, và bật/tắt nguyên nhân thì lỗi có/hết. Hết giả thuyết mà chưa xong → quay lại bước 1, lệnh chưa đủ rõ.

## 5. Sửa

1. Biến bản thu nhỏ thành test, ở chỗ **đi qua đúng đường gây lỗi**. Test quá nông (gọi một hàm trong khi lỗi cần hai bên cùng chạy) thì xanh mà vô ích. Không có chỗ đặt test phù hợp → nói rõ, đó cũng là một phát hiện.
2. Thấy test đỏ → sửa nguyên nhân, không che triệu chứng → thấy xanh.
3. Chạy lại lệnh ở bước 1 với tình huống gốc. Lỗi thất thường: chạy cùng số lần, cùng điều kiện ép như khi đo lúc hỏng.
4. Tìm chỗ khác có cùng kiểu lỗi. Trong phạm vi việc thì sửa luôn, ngoài phạm vi thì ghi **Phát sinh**.

Sửa hai lần chưa được thì nguyên nhân đang hiểu sai: quay lại bước 3 (và nâng effort theo `giao-viec`).

## 6. Dọn và ghi lại

- Tìm nhãn `[DEBUG-` trong repo: không còn dòng nào. Xoá script thử và dữ liệu tạm.
- `## Why` của PR (và mục **Thiết kế** của file việc, nếu có): nguyên nhân thật, số đo trước và sau, cách đã thử mà bỏ. Lần sau gặp lỗi gần đó sẽ tra lại chỗ này.
- Báo user bằng lời thường: lỗi do đâu, đã chứng minh hết bằng cách nào, điều gì chưa kiểm.

<!-- Viết lại cho repo này từ skill `diagnosing-bugs` của Matt Pocock: https://github.com/mattpocock/skills (MIT, © 2026 Matt Pocock). Không tự cập nhật theo bản gốc. -->
