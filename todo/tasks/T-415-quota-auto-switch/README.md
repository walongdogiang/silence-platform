---
id: T-415
title: Hết hạn mức thì chat tự chạy tiếp khi hạn mức mở lại, có nút Try again và nút đổi AI xếp theo hạn mức còn lại
type: feature
status: todo
area: [core, studio]
size: L
model:
depends: []
created: 2026-12-31
updated: 2027-01-01
---

## Ý bạn

- 🤖 **Báo:** hết hạn mức thì user phải tự bấm đổi tài khoản hoặc AI rồi gửi lại; điện thoại không đổi được.
- 👤 **Chọn:** thêm vào danh sách, làm sau bảng phân vai (T-413) · phiên `4e076fbc` · 2026-12-31
- 👤 **Yêu cầu (đổi hướng):** "tham khảo Claude và shanflow: có nút try again hoặc tự chạy khi có hạn mức, còn tự động đổi AI khi hết hạn mức thì chưa cần thiết làm"; đề xuất nút đổi AI, xếp AI còn nhiều hạn mức từ cao xuống thấp.
- 🤖 **Cảnh báo:** tự chạy tiếp có thể lặp lại lệnh đang dở; lời dặn AI kiểm trạng thái trước chỉ giảm rủi ro.
- 👤 **Chọn:** tự chạy tiếp bật sẵn, có công tắc tắt; bấm nút đổi AI là đổi và làm tiếp luôn trong chat đó; chưa viết code · 2026-12-31
- Nguồn: phiên `7867a346` · 2026-12-31
- 👤 **Chọn:** lập kế hoạch bằng Opus · medium thay cho high · 2027-01-01

## Mục tiêu

Chat dừng vì hết hạn mức thì tự làm tiếp khi hạn mức mở lại, cả khi user vắng mặt; user có mặt thì một lần bấm là chạy tiếp bằng AI khác còn hạn mức. Mức Rủi ro: chat tự gửi tin khi không ai trông.

## Phạm vi

**Làm (sơ bộ):**
- **Tự chạy tiếp:** nhớ giờ mở lại, khoảng 1–2 phút sau giờ đó thì chạy tiếp, giữ chế độ quyền của chat. App tắt lúc đó thì mở lên chạy bù. User gửi tin mới hoặc đổi AI thì huỷ lịch. Công tắc trong Settings, bật sẵn.
- **Try again:** user tự chạy tiếp, vd khi AI không báo giờ mở lại hoặc đã tắt tự chạy.
- **Nút đổi AI:** xếp theo phần trăm còn lại, cao xuống thấp, ghi số trên nút; chưa rõ số đứng sau, đã hết đứng cuối kèm giờ mở lại; bỏ AI chưa dùng được (T-417). Bấm là đổi và làm tiếp. Nút đổi tài khoản giữ như hiện nay.
- **Hạn mức của agy:** đọc bằng `agy usage --json`.
- Studio và điện thoại có đủ như nhau.
- Sửa ADR 0007 Decision 8: chỗ trỏ tới T-415 cho việc tự chuyển AI.

**Không làm:** tự đổi tài khoản hay AI khi user chưa bấm (AI dự phòng: T-419); tài khoản riêng cho từng chat (T-418); việc vắng mặt trong sandbox (đã tự chờ, T-280.4).

## Đọc trước

- `apps/studio/src/renderer/components/QuotaBar.tsx`, `quotaState.ts`, `quotaUse.ts`: hạn mức hiện chỉ giữ ở Studio, trong `localStorage`; điện thoại và lõi cần cùng số.
- `packages/core/src/sessions/manager.ts` → `quotaUntil`, `noteQuota`, `quotaOut`; `jobs/runner.ts` → `nextTry`, `waitOut` (cách việc vắng mặt chờ).
- `cutOffNote` (T-359): lời dặn không chạy lại lệnh dở. T-359 từng bác việc chat thường tự chạy tiếp sau khi app tắt; T-415 chỉ mở cho trường hợp hết hạn mức.
- `docs/frontend/composer.md` → **Hết quota**, `docs/frontend/chat.md` (nút Retry đang ẩn khi hết hạn mức).
- `agy usage --json` (1.6.7, chạy thật 2026-12-31, ~3,5 giây, 0 token): `command.data.groups[].buckets[]` có `remaining_fraction`, `reset_time`, `window`.
- Claude trên máy user (nhật ký chat 2026-11-15 → 2026-12-30): desktop tự gửi tin chạy tiếp ~1,5–2 phút sau giờ mở lại ở ít nhất 7 lần, 22 lần chờ user bấm; hạn mức tuần chưa lần nào tự chạy. Vì sao khác nhau: chưa rõ; user gõ `/search-claude auto continue usage limit desktop` nếu cần.
- ShanFlow 2.9.3 (chỉ lấy ý tưởng): `limit-continue.ts` nhớ giờ mở lại, gửi tiếp sau 1 phút, bỏ nếu app tắt qua giờ đó. Tra bằng skill `tham-khao`.

## Thiết kế chung

- **Tách ba con:** `.1` cho chat tự làm tiếp và nút Try again; `.2` cho nút đổi AI ở Studio, `.5` cho điện thoại (tách 2027-01-01: chỉ phần này nới quyền). `.1` tự đứng được: giờ mở lại nằm trong bản ghi của từng chat, không cần bảng hạn mức chung.
- **Chạy tiếp là một tin user bình thường** (như Continue của T-359), để rewind, fork, đổi AI và điện thoại không cần đường riêng. Lõi kèm lời dặn mà chat không hiện.
- **Lõi quyết, Studio và điện thoại chỉ hiện:** trang Studio có thể đang đóng khi hạn mức mở lại.

**Ba câu hỏi đã chốt:**
- Nhiều chat cùng chờ một AI: chat chờ lâu nhất đi trước; AI trả lời được rồi các chat khác mới đi, theo giới hạn số chat chạy cùng lúc.
- Chạy tiếp rồi lại hết: chờ tiếp tối đa 5 lần liền; hai lần liền chưa làm được gì thì thôi. User gửi tin thì đếm lại từ đầu.
- Số hạn mức cũ: dùng đúng luật của vòng hạn mức (`quotaUse.ts::ringOf`): tin tới giờ đặt lại; không có giờ thì tin 5 giờ. Một luật cho cả app.

## Việc con

- [x] T-415.1 Chat tự chạy tiếp khi hạn mức mở lại, có nút Try again · [chi tiết](T-415.1-auto-continue.md)
- [x] T-415.2 Nút đổi AI xếp theo hạn mức còn lại ở Studio, bấm là làm tiếp luôn; đọc hạn mức của agy · [chi tiết](T-415.2-switch-by-limit.md) · blocked-by: T-415.1
- [ ] T-415.5 Điện thoại đổi AI khi chat hết hạn mức, bấm là làm tiếp luôn · [chi tiết](T-415.5-phone-switch.md) · blocked-by: T-415.2

## Tiêu chí xong

- [ ] (user) Lần hết hạn mức thật kế tiếp: chat tự làm tiếp sau giờ mở lại, không lặp lại lệnh dở
