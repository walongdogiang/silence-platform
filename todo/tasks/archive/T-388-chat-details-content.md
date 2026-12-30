---
id: T-388
title: Cột phải của chat hiện gì và bố cục ra sao
type: feature
status: done
phase: verify
branch: feat/T-388-chat-details-content
area: [studio]
size: M
model: opus
effort: medium
model-build: opus
effort-build: medium
depends: [T-372]
created: 2026-12-28
updated: 2026-12-31
---

## Ý bạn

- 👤 **Muốn:** cột phải hiện thông tin của chat đang mở, để "vừa làm việc với AI vừa theo dõi được", thân thiện khi dùng Studio hằng ngày.
- 👤 **Yêu cầu:** tham khảo app Claude: cột hiện sẵn, chỉ mất khi user ẩn hoặc mở khung công cụ (vd terminal).
- 👤 **Chọn:** đưa thông tin gì vào và bố cục ra sao cho dễ nhìn, không rối thì làm ở việc riêng này, sau.
- 👤 **Yêu cầu (2026-12-31):** Opus medium, không high.
- Nguồn: chat «Prompt caching Claude, Codex, Agy» (`4094139b`) · 2026-12-28

## Mục tiêu

Nhìn cột phải là biết chat đang thế nào mà không bị ngộp: chọn lại thông tin nào đáng có mặt, thứ tự, và cái nào chỉ hiện khi có chuyện.

## Phạm vi

**Làm:** bản mẫu cho user duyệt trước khi code; xét thêm mục Context và cache (số từ T-387); mọi trạng thái (chat mới, đang chạy, nhiều PR, cột hẹp).
**Không làm:** lời nhắc mất cache (T-387); app điện thoại.

## Bối cảnh

- Cột này đã có (T-351, T-372.1), hiện sẵn khi chat có tin nhắn và nhường chỗ cho khung công cụ: `docs/frontend/layout.md` → Cột chi tiết chat, `docs/frontend/status.md` → Khối của chat đang mở. Đang có: Changes, Background tasks, Outputs, Environment, Connectors.
- User đã bỏ Instructions, Memory và công tắc Remote control khỏi cột này (2026-12-27, T-351.2); app Claude có cả ba. Muốn thêm lại thì hỏi.

## Thiết kế (user duyệt 2026-12-31)

Nguyên tắc: việc đang diễn ra ở trên; thông tin nền gọn một, hai dòng ở đáy; thứ đã xong và không cần làm gì thì không chiếm dòng. Thứ tự mục cố định, không nhảy.

- **Steps (mới), trên cùng:** chỉ khi lượt đang chạy và AI có danh sách bước. Đầu mục `3/5 · 18m`, một dòng là bước đang làm; bấm mở cả danh sách. Lượt hết thì mất, vì thẻ trong chat đã giữ kết quả. Một dòng thôi để không lặp thẻ `StepsCard`.
- **Changes, Outputs:** giữ nguyên.
- **Background tasks:** chỉ lệnh đang chạy và số lệnh hỏng. Bỏ "n finished", "n stopped".
- **Environment và Connectors:** bỏ tiêu đề, thành dòng ở đáy, sau một vạch mảnh. Thư mục · nhánh; khối worktree ở Changes đã ghi nhánh thì chỉ còn `thư mục · Worktree`. Connector một dòng số đếm, bấm mở danh sách như cũ; cái Failed / Needs sign-in có dòng riêng.
- **Context, cache:** không đưa vào. Vòng context luôn ở cạnh ô nhập và tự đổi màu khi sắp đầy; cache thuộc T-387, chỗ của nó là trên ô nhập.
- **Khung công cụ mở:** không giữ dòng tóm tắt; danh sách chat vẫn có chấm trạng thái và icon PR.
- Phương án bỏ: giữ năm mục như cũ rồi thêm Context, Steps đầy đủ (dài hơn, user đã thấy "hơi rối" ở T-351).

## Kế hoạch

1. [x] Mục Steps: component mới đọc dòng `steps` của lượt đang chạy (`steps.ts`), dùng lại dấu và đồng hồ của `StepsCard.tsx`; nối ở `ChatDetails` / `App.tsx` (tối đa 10 dòng thêm) · kiểm: test component
2. [x] `BackgroundTasks.tsx`: bỏ dòng finished / stopped; mục mất sau khi bấm Stop thì trả focus về ô nhập (focus trống thì Esc từ chối thẻ quyền) · kiểm: test component, e2e
3. [x] `ChatOverview.tsx`: đáy thay Environment + Connectors, `hasOverview` theo luật mới; `styles.css` · kiểm: `ChatOverview.test.tsx`
4. [x] Sửa `chat-overview.spec.ts`, chụp sáng và tối ở 1366×728, tự soát mọi trạng thái
5. [x] `status.md`, `layout.md`, rule `frontend-shell.md`, `codemap.md`

## Tiêu chí xong

- [x] Steps hiện khi lượt chạy có danh sách bước, mất khi lượt hết — kiểm: test component → `vitest run ChatOverview` và `steps.spec.ts` → pass
- [x] Không còn "n finished"; lệnh hỏng vẫn hiện; Stop xong focus không rơi vào chỗ trống — kiểm: test component, `chat-overview.spec.ts` → hai bài đó → pass
- [x] Nhánh chỉ ghi một lần; connector hỏng có dòng riêng, còn lại một dòng — kiểm: `ChatOverview.test.tsx` → pass
- [x] Không tràn ngang ở 230px và 280px, sáng và tối — kiểm: `chat-overview.spec.ts`, ảnh chụp → pass; đã soát ảnh sáng, tối, 230px
- [x] Typecheck Studio, `check:docs`, `check:rules`, `check:long-files` xanh — kiểm: các lệnh đó → xanh
- [ ] Cả bộ test Studio và e2e (CI)
- [ ] (user) Dùng thử với chat thật

## Nhật ký

### 2026-12-31 · build, verify · Opus
- Quyết định: CSS của các dòng trong cột chuyển sang `chatOverview.css`, vì `styles.css` đã chạm mức thêm dòng cho file dài.
- Phát hiện: test không thấy dòng Steps bị thụt lề (lề mặc định của `ol`), chỉ ảnh chụp thấy; đã thêm kiểm tra thẳng hàng vào `steps.spec.ts`.
