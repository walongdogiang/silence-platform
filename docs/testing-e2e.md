---
description: Test end-to-end Studio bằng Playwright — lệnh chạy, AI giả SILENCE_E2E_FAKE_AI, test Claude thật chạy tay, cách cô lập dữ liệu, cách thêm test.
type: reference
code:
  - apps/studio/e2e
  - apps/studio/playwright.config.ts
  - packages/core/src/testing/fakeClaude.ts
---
# Test end-to-end Studio (Playwright)

Playwright mở **bản build thật** của Studio (`apps/studio/out`), bấm và gõ như người dùng, rồi kiểm chữ trên giao diện. Thay cho việc kiểm tay bằng điều khiển máy (T-151).

## Lệnh

| Lệnh | Chạy gì | Tốn quota |
| --- | --- | --- |
| `npm run studio:e2e` (gốc) = `npm run test:e2e --workspace @silence/studio` | Build lõi + Studio, chạy project `fake` (AI giả) | Không |
| `npm run test:e2e:live --workspace @silence/studio` | Build, chạy project `live` (Claude CLI thật, cần đã đăng nhập) | Có, ít |

- Chạy lại không build: `npx playwright test --project=fake` trong `apps/studio` (nhớ build lại khi đổi `packages/core`, xem **Chốt chặn quota**).
- Xem log main/lõi/renderer: đặt `E2E_DEBUG=1`.
- Hỏng thì có ảnh và trace ở `apps/studio/test-results/` (`npx playwright show-trace <trace.zip>`).
- CI: job `studio-e2e` trong `.github/workflows/ci.yml` chạy project `fake` trên Windows; hỏng thì tải artifact `playwright-report`.
- Live chạy tay khi đổi adapter Claude hoặc luồng Dừng/duyệt; không chạy trên CI.

## AI giả

`SILENCE_E2E_FAKE_AI=1` → `packages/core/src/host/utility.ts` thay Claude CLI bằng `testing/fakeClaude.ts` (`fakeClaudeQuery`, `fakeAiSessions`): không gọi model, không đọc/ghi phiên Claude thật. Kịch bản theo từ khoá trong tin nhắn:

| Tin chứa | AI giả làm |
| --- | --- |
| `slow` | Nói "Running a slow command.", chạy `echo slow` (tự cho phép), chờ tới khi bị Dừng |
| `ask` | Xin chạy `npm install left-pad` (hiện thẻ duyệt); Deny → "Fake reply: not installed.", Allow → "Fake reply: installed." |
| khác | "Fake reply: &lt;tin nhắn&gt;" |

Test đơn vị của kịch bản: `packages/core/src/testing/fakeClaude.test.ts`.

## Cô lập và dọn dẹp

`e2e/fixtures.ts` (`launchStudio`, fixture `studio`) cho mỗi test:

- thư mục tạm `silence-e2e-*`: `SILENCE_CORE_DATA`, `SILENCE_HOME`, `SILENCE_WORKTREES`, hồ sơ Electron (`--user-data-dir`);
- một repo git tạm làm workspace; hộp chọn thư mục được thay để trả repo đó;
- đóng Studio và xoá thư mục tạm sau test, kể cả khi mở Studio lỗi giữa chừng.

## Chốt chặn quota

Lõi in `[core] ready {"host": …}`; với AI giả host là `electron-utility+fake-ai`. Test AI giả **dừng ngay** nếu host không phải bản giả (vd `packages/core/dist` cũ chưa có AI giả) để không gọi nhầm Claude thật.

## Thêm test

- Test AI giả: file `apps/studio/e2e/<tên>.spec.ts`, dùng `test`/`expect` từ `./fixtures`, `studio.send(text)` để gửi.
- Cần kịch bản AI mới: thêm từ khoá trong `fakeClaude.ts` + case trong `fakeClaude.test.ts`.
- Test Claude thật: `apps/studio/e2e/live/<tên>.spec.ts`, `launchStudio({ fakeAi: false })`, xoá chat ở cuối để xoá luôn phiên Claude.
- Tìm phần tử theo vai trò/nhãn (`getByRole`, chữ trong `renderer/i18n.ts`), không theo class CSS khi có nhãn.
