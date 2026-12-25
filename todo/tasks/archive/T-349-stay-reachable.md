---
id: T-349
title: Máy ở nhà luôn liên lạc được từ điện thoại
type: feature
status: done
phase: verify
area: [studio, core, docs]
size: M
model: opus
model-build: opus
effort: high
effort-build: medium
depends: [T-345]
branch: feat/T-349-stay-reachable
created: 2026-12-26
updated: 2026-12-26
---

## Ý bạn

- 👤 **Muốn:** làm việc hầu hết trên điện thoại: "chỉ cần bật laptop ở nhà, và cầm theo điện thoại"; có lỗi thì "tôi không có sẵn máy tính ngay tại đó".
- 👤 **Chọn:** "làm phần máy ở nhà luôn liên lạc được trước".
- 👤 **Hỏi:** app điện thoại chỉ nối khi bấm nút Connect để đỡ tốn pin, "không biết ý bạn sao".
- 🤖 **Đề xuất:** mở app thì tự nối, ẩn app thì ngắt hẳn; nút Connect now chỉ hiện khi chưa nối được.
- Nguồn: chat về 5ilence trên điện thoại (phiên f56f7350) · 2026-12-26

## Mục tiêu

Remote control đang bật thì không lỗi nào tự hết được lại phải có người ngồi trước máy: máy không tự ngủ, 5ilence tự lên sau khi đăng nhập Windows, lõi và cổng điện thoại tự lên lại.

## Phạm vi

**Làm:** không ngủ khi cắm sạc; mở cùng Windows (gộp T-280.13); lõi thử lại mãi; cổng 47615 thử lại; app điện thoại ngắt khi ẩn và có nút nối ngay.
**Không làm:** mọi thứ về Tailscale và ghép (T-345); đánh thức máy đang ngủ; tự đăng nhập Windows; đổi cài đặt nguồn hay nắp máy của Windows; chat thường tự làm tiếp sau khi mất mạng.

## Đọc trước

- `apps/studio/src/main/coreSupervisor.ts` → `down`, `begin`; `coreSupervisor.test.ts`; `docs/frontend/composer.md` → **Lõi dừng**. Giới hạn 3 lần trong 10 phút là của T-155 (chống lặp sập).
- `apps/studio/src/main/index.ts` → `jobAwakeId`, `createWindow` (`show: true`), `requestSingleInstanceLock`; `jobWatch.ts`.
- `packages/core/src/api/remote.ts` → `listen` (lỗi cổng bận thì thôi, không thử lại).
- `apps/studio/src/remote/client.ts` → `wake`, `later`; `App.tsx` → `Connected`; `sendOnce.ts`.
- T-345 (đang làm ở chat khác) sửa `remote.ts`, `main/index.ts`, `remote/App.tsx`, `PhoneSection.tsx`. T-327.6 sửa `remote/**`.

## Bối cảnh (kiểm 2026-12-26, máy user)

- Laptop, chỉ có ngủ S3; đang đặt tự ngủ sau 2 giờ cả khi cắm sạc lẫn dùng pin.
- Tailscale chạy dạng unattended nhưng đang Stopped. T-345 đã chốt không tự `up` lúc mở Studio, vì sẽ giành lại thứ user vừa tắt; việc này theo quyết định đó.
- Studio chạy từ mã nguồn (`pnpm studio` = `build-if-changed`, `ensure:electron`, `electron-vite dev`), không có bản cài. Vì vậy mở cùng Windows cần một trình khởi động, không chỉ `setLoginItemSettings` trỏ vào exe.
- App điện thoại: hỏi định kỳ đã dừng khi ẩn (`Home.tsx`, `Jobs.tsx` kiểm `visibilityState`), nhưng socket và lịch nối lại của `client.ts` không dừng theo; chưa đo tốn bao nhiêu pin.

## Thiết kế

- **Không ngủ:** main giữ `powerSaveBlocker` (`prevent-app-suspension`) khi Remote control bật **và** đang cắm sạc (`powerMonitor` `on-ac` / `on-battery`). Dùng pin thì để Windows ngủ như thường. Gập máy hoặc bấm Sleep thì máy vẫn ngủ.
- **Mở cùng Windows:** công tắc **Start with Windows** ở Settings → General, mặc định tắt. Bật thì ghi một mục ở `HKCU\…\Run` (không cần quản trị), chạy trình khởi động ẩn làm đúng các bước của `pnpm studio` ở thư mục chính; cửa sổ mở ẩn dưới khay. Studio thoát ngoài ý muốn thì mở lại, tối đa 3 lần; Quit thì thôi. Ghi log ra thư mục dữ liệu.
- **Lõi:** sau 3 lần nhanh thì thử lại chậm: 1, 5 rồi mỗi 15 phút, không bỏ cuộc; áp dụng cả khi lần khởi động đầu hỏng. **Restart core** vẫn bấm được trong lúc chờ.
- **Cổng 47615 bận:** thử lại mỗi 30 giây khi Remote control còn bật.
- **Điện thoại:** ẩn quá 30 giây và không còn lệnh đang chờ thì đóng socket, dừng lịch nối lại (đang mất kết nối thì thử tiếp tới 2 phút, bằng hạn tự gửi lại lệnh); hiện lại thì nối ngay. Một lần thử hỏng thì có nút **Connect now** tới khi nối được. Thông báo đẩy không phụ thuộc socket nên vẫn tới.

**Đã cân nhắc, bỏ:**
- Phải bấm Connect mỗi lần mở app: thêm một bước mà không đỡ pin hơn ngắt khi ẩn.
- Giữ máy thức cả khi dùng pin: mất điện là cạn pin, và laptop mang theo sẽ nóng trong túi nếu chưa gập.
- Dịch vụ Windows chạy trước khi đăng nhập: đăng nhập của Claude, Codex, agy nằm trong tài khoản user.

## Kế hoạch

1. [x] Lõi thử lại chậm: test đỏ trước · `coreSupervisor.ts` → `down` — kiểm: `vitest run src/main/coreSupervisor.test.ts`.
2. [x] Không ngủ: `main/stayAwake.ts` (logic thuần) + nối vào `main/index.ts` — kiểm: `stayAwake.test.ts`.
3. [x] Mở cùng Windows: `main/startup.ts`, `apps/studio/scripts/login-start.cjs`, `GeneralSection.tsx`, `preload`, `settingsIndex.ts`, `i18n.ts`; cờ mở ẩn ở `createWindow` — kiểm: `startup.test.ts`, `test:e2e tray.spec.ts`. Test không ghi registry thật.
4. [x] Chờ T-345 merge, rebase, rồi: cổng thử lại ở `remote.ts` → `listen`; trạng thái không ngủ lấy từ `remote.changed` — kiểm: `vitest run src/api/remote.test.ts`.
5. [x] Điện thoại: `client.ts` → `hide`, `rest`, `now`, `App.tsx`, `text.ts` (Anh, Việt) — kiểm: `client.test.ts`, `test:e2e phone.spec.ts`, ảnh chụp sáng và tối.
6. [x] Docs: `phone.md`, `layout.md`, `composer.md`, `codemap.md` — kiểm: `pnpm check:docs`.

## Tiêu chí xong

- [x] Remote control bật và cắm sạc thì giữ máy thức; rút sạc hoặc tắt Remote control thì thôi — kiểm: `stayAwake.test.ts` → 3 pass (logic; chưa để máy thật quá 2 giờ)
- [x] Bật Start with Windows thì có mục khởi động, tắt thì mất; mở kiểu đó thì cửa sổ ẩn dưới khay — kiểm: `startup.test.ts` → 2 pass (nội dung mục), `tray.spec.ts` → 3 pass, chạy tay `login-start.cjs`; ghi vào Windows thật để user thử
- [x] Lõi sập lần thứ 4 vẫn tự lên lại, không lặp nhanh — kiểm: `coreSupervisor.test.ts` → 14 pass
- [x] Cổng bận rồi rảnh thì điện thoại nối được mà không phải làm gì ở máy — kiểm: `remoteListen.test.ts`, `remote.test.ts` → 54 pass
- [x] Điện thoại ẩn thì ngắt, mở lại thì tự nối, lệnh đang gửi không mất — kiểm: `client.test.ts` xanh, `phone.spec.ts` xanh (vài test phải chạy lại vì quá giờ lúc CPU 100%)
- [ ] Toàn bộ test lõi và e2e (CI)
- [ ] (user) Bật Start with Windows trong Settings → General. Để máy cắm sạc quá 2 giờ rồi mở app; khởi động lại máy, đăng nhập Windows rồi mở app

## Nhật ký

### 2026-12-26 · plan · Opus
- User duyệt cổng, chọn mở app là tự nối.
- Trình mở cùng Windows chạy thật trên dữ liệu tạm: cửa sổ ẩn, lõi sẵn sàng sau ~30 giây, bị diệt thì tự mở lại sau 10 giây. Chưa ghi mục khởi động vào Windows thật: user thử bằng công tắc.
- Máy bận (CPU 100%) làm e2e và `core.test.ts`, `gitPatch.test.ts` quá giờ; chạy lại lúc rảnh thì xanh.
- `phone.spec.ts` (T-191) đọc `chat.jsonl` trước khi lõi ghi xong nên đỏ khi đĩa bận: cho test chờ.
