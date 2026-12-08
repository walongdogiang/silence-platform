---
id: T-165
title: Nút "Mở trong VS Code" trong Studio
type: feature
status: done
phase: verify
area: [studio]
size: S
model: sonnet
branch: feat/T-165-open-in-vscode
pr: 236
created: 2026-12-09
updated: 2026-12-09
---

## Ý bạn

- 👤 **Muốn:** sửa tay trong IDE quen thuộc thay vì 5ilence làm extension IDE (phản biện 2026-12-09).
- 👤 **Chọn:** duyệt sẵn; agent tự rà thiết kế tới khi hết rủi ro rồi làm và merge.

## Mục tiêu

Đang xem file hoặc thư mục trong Studio thì bấm một nút là mở đúng chỗ đó trong VS Code. Máy không có VS Code thì không có nút.

## Phạm vi

**Làm:** nút ở đầu cột Explorer (mở thư mục workspace) và ở dòng tên file của DiffPane (mở file, kèm dòng).
**Không làm:** menu chuột phải trong cây, mở IDE khác, cài đặt chọn IDE, đổi chip `path:line` trong chat.

## Thiết kế

- **Đã chốt:** spawn ở main (`main/vscode.ts`), không qua lõi. Preload mở `window.silence.vscode.{available,open}`.
- Windows: không chạy `code.cmd` (phải qua `cmd.exe`, tên file có `&`, `%` thành lệnh). Tìm `code.cmd` trên PATH rồi gọi thẳng `..\Code.exe` với mảng tham số.
- Chỉ nhận mục PATH tuyệt đối, bỏ mục có `node_modules`; từ chối nếu `Code.exe` nằm trong workspace.
- Đường dẫn: `realpath` phải nằm trong thư mục gốc gửi kèm (workspace, hoặc worktree của chat khi xem diff).
- `cwd` của tiến trình con là thư mục home (đặt trong workspace thì Windows khoá thư mục, xoá worktree sẽ hỏng).
- File: `<gốc> --goto <file>:<dòng>` để mở đúng cửa sổ dự án.
- Dòng: con trỏ đang đứng (nếu còn trong khung nhìn); diff thì chỗ đổi đầu tiên; còn lại là dòng trên cùng khi đã cuộn.
- Đã tự chọn: nút icon, tooltip "Open in VS Code" (UI chỉ tiếng Anh); lỗi thì icon chuyển đỏ cảnh báo vài giây.

## Tự rà (thay cổng duyệt)

- Vòng 1: chạy `code.cmd` qua shell → chèn lệnh → đổi sang `Code.exe` trực tiếp. PATH của `npm run` có `node_modules/.bin` → file `code` cấy sẵn → bỏ các mục đó.
- Vòng 2: `cwd` mặc định khoá worktree → đặt home. `windowsHide` sẽ giấu luôn cửa sổ VS Code → không đặt. `ELECTRON_RUN_AS_NODE` thừa hưởng → xoá khỏi env.
- Vòng 3: diff của lõi dùng đường dẫn tuyệt đối (có thể trong worktree) → gốc lấy theo thư mục chứa nó; file mới chưa ghi → main báo không tìm thấy, nút hiện lỗi.
- Vòng 4: renderer tự gửi thư mục gốc (như `fs.read`); mở trong trình soạn thảo không chạy file, VS Code còn có Workspace Trust → đủ. Chỉ cửa sổ chính được gọi. Hợp đồng: preload + `global.d.ts` + main; spec + rule. Không thấy gì mới.

## Kế hoạch

1. [x] `main/vscode.ts` + test (tìm VS Code, kiểm đường dẫn, spawn thật) · nối ở `main/index.ts`, `preload`, `global.d.ts`
2. [x] `components/VsCodeButton.tsx`, `vscodeTarget.ts` + test · gắn vào Explorer, DiffPane · i18n
3. [x] `e2e/vscode.spec.ts` · spec `docs/frontend/layout.md`, rule shell, codemap

## Tiêu chí xong

- [x] Không có VS Code trên PATH thì không có nút; có thì có — kiểm: `vscode.test.ts`, `e2e/vscode.spec.ts` → pass
- [x] Bấm nút gọi VS Code với đúng thư mục / file / dòng, tên có dấu cách và `&` vẫn nguyên một tham số — kiểm: vitest (dòng, ký tự lạ), Playwright (thư mục, file) → pass
- [x] Đường dẫn ngoài thư mục gốc bị từ chối — kiểm: vitest → pass
- [x] `tsc` và vitest Studio xanh; `check:docs`, `check:rules` xanh — → 482 test pass, check OK
- [ ] (user) Bấm nút trên app thật: VS Code mở đúng file, đúng dòng

## Phát sinh

- Chip `path:line` trong chat mở file nhưng không cuộn tới dòng, nên bấm nút VS Code ngay sau đó mở ở đầu file.
- `e2e/approval.spec.ts` đỏ một lần khi chạy cả bộ trên máy này (6/7), chạy riêng thì xanh (48 s).
