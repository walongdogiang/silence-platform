---
description: Đầu nối chung cho AI bất kỳ nói ACP, chạy từ lệnh khởi động của nó — mở phiên, mode đã kiểm, đọc lời gọi theo nội dung, việc làm mà không hỏi, tắt cả cây tiến trình, giới hạn.
type: spec
status: draft
code:
  - packages/core/src/backends/acp/index.ts
  - packages/core/src/backends/acp/toolMap.ts
  - packages/core/src/backends/acp/command.ts
  - packages/core/src/permissions/unasked.ts
---
# Adapter ACP chung

Một lớp (`AcpBackend`) cho mọi AI user thêm bằng lệnh của nó (T-367.5), không nhánh theo tên AI. Phiên và lượt nằm ở lớp nền `backends/shared/acp/session.ts`, dùng chung với agy. Claude, Codex, agy giữ đầu nối riêng.

**Chưa đăng ký vào lõi:** thêm / bỏ AI và bài kiểm là T-367.6, cấu hình repo T-367.7, công cụ của lõi T-367.9. Số đo trên AI thật: `todo/tasks/T-367-open-ai-list/T-367.1-acp-spike.md`.

## Mở phiên

`AcpAi`: `{ id: "acp-<tên>", name, command, args, mode? }`. Tất cả trong một hạn 90 giây; hỏng ở bước nào cũng tắt tiến trình.

1. Tìm `command` trong các thư mục tuyệt đối của `PATH`. Không bao giờ tìm trong thư mục chat; `./foo` bị từ chối, và cả `npx`, `npm`, `pnpm`, `yarn`, `bun`: chúng chạy bản trong `node_modules` của repo trước (đo 2026-12-27).
2. `initialize` (phiên bản giao thức phải là 1) → `session/new`. Không có `session/load`: `resume` ném `CannotResume`, chat mở lại thì phiên mới nhận cả cuộc trò chuyện.
3. Model và mức suy nghĩ, tìm theo `category` của `configOptions` (`id` mỗi AI một khác).
4. **Đặt mode sau cùng** (`configOptions` có `category: "mode"`, không thì `modes`) rồi đọc lại. AI có mode mà `AcpAi` không ghi mode, hoặc mode đã ghi không còn → không mở.

Đổi model thì đặt lại mode. AI tự rời mode đã kiểm → báo lỗi, dừng lượt, đóng; tin sau mở tiến trình mới. `setMode` của chat không gửi gì: Ask và Plan do lõi giữ.

## Chạy và tắt (`command.ts`)

- **Windows tìm chương trình trong thư mục hiện tại trước.** Đo 2026-12-27: `foo` chạy `foo.cmd` của repo, và vỏ npm gọi `node` chạy `node.cmd` của repo dù lệnh AI là đường dẫn tuyệt đối. Vì vậy chạy bằng đường dẫn đầy đủ và đặt `NoDefaultCurrentDirectoryInExePath=1`; bỏ mục tương đối trong `PATH`. Biến này theo xuống lệnh của AI: trong `cmd.exe` phải gõ `.\x.bat` thay cho `x.bat`.
- `.cmd` / `.bat` chạy qua `cmd.exe`, tham số bọc trong ngoặc kép; tham số có `"`, `%` hay xuống dòng → không chạy.
- Env như terminal, gồm khoá API user tự đặt, bỏ biến mà app chủ đặt cho tiến trình con (`claude/env.ts`).
- Tắt: `killTree` xong mới đóng stdin. Ngược lại thì gốc thoát và lệnh con tách rời còn chạy.

## Đọc một lời gọi (`toolMap.ts`)

Các tin cùng `toolCallId` được ghép trước khi đọc: trường vắng hay `null` giữ giá trị cũ, `rawInput` rỗng không nói gì. Mã dùng lại cho lời gọi khác thì bắt đầu sạch.

Xét theo thứ tự, **không theo `kind`** (tuỳ chọn, chỉ là nhãn):

| Lời gọi có | Thành |
| --- | --- |
| Tên `mcp__a__b`, hoặc `server` + `tool` | MCP `mcp__a__b` |
| Trường lệnh (`command`, `cmd`…) | `shell`; chỉ khi các trường khác vô hại |
| Khối `diff` | `write` / `edit`, mỗi file một lời hỏi, một cái bị từ chối là từ chối hết |
| `url` hay `action` ở `search` / `fetch` / `read` | `web_fetch`, `web_search` |
| Còn lại | theo `kind`; loại lạ là `other` |

- **Đọc không ra** (`unreadable`, mã `UNREADABLE_CALL`): thiếu lệnh hay đường dẫn, chỉ có tiêu đề, đọc hay tìm kèm tham số lạ hoặc nội dung mới, lệnh kèm tham số lạ, chạy ngoài thư mục chat, file có tên mà không có diff, hai phần nói khác nhau. Luôn hỏi, thẻ hiện nguyên yêu cầu.
- **Tên:** `raw.tool` là `<mã AI>__<loại>`, nên "Luôn cho phép" chỉ mở đúng AI đó. Tên AI gửi chỉ để hiện (`tool <tên>`). `mcp__silence__…` bị từ chối.

## Xin phép và từ chối

- Chỉ chọn `allow_once` / `reject_once`. `switch_mode` luôn bị từ chối. Đang Dừng thì trả `cancelled`.
- ACP không có chỗ ghi lý do từ chối. AI dừng lượt vì bị từ chối (`cancelled`, như Codex) thì lõi gửi lý do thành một tin, tối đa 3 lần; AI tự đi tiếp (Claude) thì không gửi. `cancelled` mà user không bấm Dừng là lượt **hoàn tất**.
- AI không dừng sau 10 giây → tắt cả cây.

## Làm mà không hỏi

Yêu cầu không có `toolCallId` bị từ chối. Lời gọi kết thúc mà chưa từng hỏi, xong khi thẻ còn mở, đã bị từ chối, hay có `rawInput` / `kind` khác lúc được duyệt (`sinceAllowed`) → `hooks.unasked` → `permissions/unasked.ts::judgeUnasked`; bảng xử lý: [security/permissions.md](../security/permissions.md) → AI thêm qua ACP. `failed` chỉ tính khi có mã thoát.

## Giới hạn

- Chỉ thấy được **sau** khi lệnh đầu tiên đã chạy.
- AI không gửi `rawInput`: mọi lệnh đều "đọc không ra", luôn hỏi; duyệt rồi thì lệnh thật (gửi lúc xong) chỉ ghi audit, còn chạy không hỏi thì dừng lượt mỗi lần.
- Codex qua ACP trên Windows đôi khi bọc một lệnh chỉ đọc trong hai lớp shell: lượt bị dừng (đo 2026-12-27: 2 trong 5 lần chạy bài thử), AI không bị khoá.
- AI tự thoát trên Windows thì lệnh con nó để lại không tìm được.
- Tìm chỉ có `query` mà không có thư mục có thể là tìm web: kết quả bị đánh dấu dữ liệu ngoài, nhưng luật deny `WebSearch` không giữ được.
- Tin của phiên phụ (mã phiên khác) không hiện.
- Hai `diff` cùng một file trong một yêu cầu: hỏi như "đọc không ra".

## Kiểm

`packages/core/src/backends/acp/*.test.ts` (AI giả, tiến trình thật cho `command.test.ts`), `sessions/acpChat.test.ts` (cả đường chat), `permissions/unasked.test.ts`; AI thật: `acp.live.test.ts`, chạy tay.
