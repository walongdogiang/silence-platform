---
name: giao-viec
description: Xếp mức khó của một việc code rồi chọn effort, có cần AI riêng rà kế hoạch hay soát code không, sao cho chất lượng tốt mà ít token. Dùng khi bắt đầu lập kế hoạch cho một việc trong todo/ hay /sprint, trước khi commit việc đó, và khi user gõ /giao-viec kèm một việc không có trong danh sách.
argument-hint: "[T-xxx | mô tả việc]"
---

# giao-viec — làm việc này ở mức nào

Skill `todo` và `sprint` dùng file này để chọn mức kiểm, model và effort. File này thắng khi khác nhau, kể cả số vòng trong `/phan-bien`. `/work` có bảng riêng.

Việc: $ARGUMENTS
- `T-xxx` → làm theo skill `todo` (nhận việc, cổng duyệt, đóng việc).
- Mô tả việc → không cần file trong `todo/`; khi nào phải hỏi user: `task-git` → **Việc không có `T-xxx`**.
- Trống → đang được skill khác gọi, đọc luật dưới đây.

## Ba mức

| Mức | Khi nào | Kế hoạch | Rà kế hoạch | Viết code | Soát code trước commit |
|---|---|---|---|---|---|
| **Nhỏ** | 0–2 file code, cách sửa rõ, không thuộc Rủi ro | `medium` | Tự rà | `medium` | Tự rà diff |
| **Thường** | Còn lại | `medium` | Tự rà | `medium` | Một AI riêng, nếu lúc merge script không soát |
| **Rủi ro** | Việc **làm thay đổi** một trong bốn thứ: quyền hay luật chặn; bí mật, tài khoản; xoá hoặc ghi đè dữ liệu; nhiều chat hay tiến trình cùng làm một lúc | `high` | Một AI riêng, một lần | `medium` | Một AI riêng, nếu lúc merge script không soát |

- Model: Opus cho mọi pha. Đang chạy model khác thì theo `todo` → **Model và effort**; không đổi model giữa chat (phải ghi lại toàn bộ cache).
- Xếp theo **nội dung thay đổi**, không theo đường dẫn: sửa một câu chữ trong file quyền không phải Rủi ro. Đường dẫn nhạy cảm đã có script lúc merge lo.
- Xếp hai lần: lúc bắt đầu lập kế hoạch, và trước khi commit theo diff thật (chỉ được nâng). Không chắc thì lấy mức cao hơn. Nâng lên Rủi ro khi đã viết code: không quay lại rà kế hoạch, chỉ soát code.
- Nói một dòng ngay khi xếp, và ghi lại ở cổng duyệt: `Mức Thường: 5 file, không đụng quyền · soát code: AI riêng / script lúc merge`.
- **Tự rà:** hỏng ở ca nào, giả định nào đã kiểm bằng code, bỏ được phần nào.

## Effort

- Đổi bằng `mcp__ccd_session_mgmt__set_session_effort` (`session_id: "self"`), chỉ khi khác mức đang chạy: Rủi ro thì `high` lúc lập kế hoạch, về `medium` khi bắt đầu code. Git giữ `medium`. Không có công cụ đó (CLI) hoặc bị từ chối → nói một dòng, làm tiếp.
- Không bao giờ quá `high`. Code đang ở `medium` mà sửa cùng một lỗi 2 lần chưa được → lên `high` cho riêng lỗi đó, xong thì về `medium`.

## Soát code ở đúng một nơi

`scripts/pr-merge.mjs` tự gọi hai AI soát khi PR vượt `maxFilesAutoMerge` / `maxLinesAutoMerge` hoặc đụng `reviewPaths` (`.claude/git-policy.json`; file `*.test.*` không tính vào `reviewPaths`). Trước khi commit, stage từng file rồi đếm như GitHub đếm: `git diff --cached -M --stat --merge-base origin/main`, so với ba điều đó. Sát ngưỡng thì coi như script không soát.
- **Script sẽ soát** → không mở AI soát trong chat; tự đọc lại diff một lượt.
- **Script không soát, mức Thường hoặc Rủi ro** → một AI riêng soát một lần khi test đã xanh.

Kế hoạch dự kiến quá `maxLinesAutoMerge` dòng mà có phần chạy được riêng → tách thành nhiều PR: PR càng to càng nhiều vòng soát và vá. Không cắt gượng một thay đổi thành hai PR hỏng lẫn nhau.

## AI riêng

Một subagent mới (`general-purpose`, `model: "opus"`, `effort: "high"`, không fork), chỉ đọc. Một vòng.
- **Đưa:** mục tiêu, tiêu chí, quyết định của user, đường dẫn worktree, và kế hoạch hoặc cách lấy diff so với `origin/main` (kể cả file mới, chưa commit). **Không đưa** lý lẽ của bạn, chỗ bạn nghi hay tin là đúng.
- **Đòi:** lỗi thật, mỗi lỗi có mức nặng / vừa / nhỏ, `file:dòng` và ca cụ thể gây hỏng; file đã đọc; điều không kiểm được. Tối đa ~600 từ.
- **Rủi ro:** dặn thêm "tìm cách phá", và trả lời: hai bên làm cùng lúc? một bên chết giữa chừng? tin đến trễ, hai lần, sai thứ tự? Không chạy thật lệnh nguy hiểm.
- Trong lúc nó đọc thì không sửa file nào. Hỏng, trống hay chưa đọc file nào = chưa soát, chạy lại; chưa có kết quả thì không commit.
- **Tự kiểm từng lỗi.** Có thật → sửa, chạy lại test liên quan. Bác lỗi nặng phải có test hoặc `file:dòng` chứng minh. Không soát vòng hai: sửa xong mà thêm logic mới thì ghi vào mô tả PR phần nào chưa ai soát lại.

## Giữ chat gọn

Phần lớn token là đọc lại chat, không phải viết ra.
- Tìm ký hiệu rồi đọc đoạn dòng; không đọc lại file đã đọc, không đọc skill hay thẻ chưa tới bước dùng (`task-git`: đọc lúc sắp commit).
- Test, build, log CI ghi ra file; chỉ in số đạt / hỏng và phần lỗi. Ảnh chụp chỉ khi phải xem bằng mắt.
- Lệnh không phụ thuộc nhau thì gộp một lượt.
- Từ commit tới merge làm theo `task-git` → **Commit tới merge**. Merge xong thì việc kế mở chat mới.
