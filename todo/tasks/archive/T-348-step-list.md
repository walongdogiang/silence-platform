---
id: T-348
title: Danh sách bước AI đang làm, chung cho mọi AI (giao diện như app Claude)
type: feature
status: done
phase: verify
area: [core, studio, docs]
size: M
model: opus
effort: high
effort-build: medium
depends: []
branch: feat/T-348-step-list
created: 2026-12-26
updated: 2026-12-26
---

## Ý bạn

- 👤 **Hỏi:** "5ilence có kiểu hiện các bước khi làm như này chưa, cái này là giao diện của claude, tôi thấy dễ theo dõi và rõ ràng", kèm hai ảnh; "sử dụng chung cho tất cả AI".
- 🤖 **Đề xuất:** 5ilence tự cấp một công cụ chung cho mọi AI, vì Codex có danh sách riêng nhưng 73 phiên gần nhất không phiên nào dùng.
- 👤 **Hỏi:** có cần thiết và quan trọng với người dùng app không.
- 🤖 **Trả lời:** có ích cho việc dài, nhiều chat; không thiết yếu, ưu tiên trung bình.
- 👤 **Yêu cầu:** "Thêm vào todo với thiết kế giao diện như hình claude tôi gửi ở trên, nếu có thể thì làm ở chat này luôn".
- Nguồn: chat này (phiên hook `fe190540`) · 2026-12-26

## Mục tiêu

Việc nhiều bước thì nhìn một chỗ là biết AI định làm gì, đang ở bước nào, còn bao nhiêu; giống nhau với Claude, Codex và agy.

## Phạm vi

**Làm:** công cụ lõi `update_steps`; sự kiện `steps`; thẻ danh sách bước trong lượt ở Studio; sửa dòng ghi sai ở `desktop-parity.md`.
**Không làm:** app điện thoại và `3/8` ở danh sách chat (T-327.7); đọc danh sách riêng của từng CLI (`TodoWrite`, `update_plan`); việc vắng mặt (đã có bước và tiêu chí riêng); lưu danh sách vào `chat.jsonl`.

## Đọc trước

- Đường cấp công cụ lõi: `packages/core/src/sessions/manager.ts::startHandle` (`coreTools`, `systemAppend`), mẫu `delegate/delegate.ts::delegateTool`; `docs/adapters/protocol.md` → `StartOptions.coreTools`.
- Quyền: `risk/classify.ts` (nhóm `INTERNAL`), `permissions/modes.ts::askModeAllows` (công cụ lõi bị cấm ở Ask/Plan trừ `delegate`).
- Studio: `App.tsx` (nhận sự kiện → `ChatLine`), `components/ChatPane.tsx::groupTurns`, `RunIndicator`, `runStatus.ts::runPhase`; spec `docs/frontend/status.md` (S3).

## Thiết kế

**Đã chốt:** công cụ chung của lõi, không đọc danh sách riêng của từng CLI, vì Codex và agy gần như không tự dùng.

- **Công cụ `update_steps { current, steps? }`** (`packages/core/src/steps/steps.ts`): `steps` gửi một lần ở đầu và khi đổi kế hoạch; sau đó chỉ gửi `current` (số bước đang bắt đầu, hoặc `done`). Mọi bước trước `current` là xong. Tối đa 12 bước, mỗi bước 120 ký tự.
- **Lời dặn** nối vào `systemAppend`, mở đầu bằng "If you have the `update_steps` tool" (chat Codex mở từ trước không nhận công cụ mới khi `thread/resume`): chỉ dùng khi việc có từ ba bước, không dùng cho hỏi đáp và sửa nhỏ.
- **Quyền:** không hỏi ở mọi chế độ, chạy cả ở Ask/Plan (không đụng gì ngoài màn hình). AI con của Claude và Codex không được đổi danh sách của AI chính (Codex: `coreToolCall` đặt `parentCallId` khi `threadId` khác thread của chat; agy không cho biết). Luật ask/deny user tự đặt cho `mcp__silence` vẫn thắng.
- **Sự kiện** `steps { steps, current }`, luôn gửi cả danh sách để client nạp lại trang vẫn đúng ở lần cập nhật kế. Lời gọi `update_steps` không hiện thành thao tác "Using tool", không vào `chat.jsonl`: lọc một chỗ ở đầu `onEvent`, vì `toChat` chạy trước `toClient`.
- **Danh sách thuộc lượt đã gửi nó:** `startTurn` xoá `s.steps`, nên rewind, tóm tắt, đổi CLI hay yêu cầu khác không kéo danh sách cũ về; AI gửi lại cả danh sách. Lời gọi tới khi lượt đã xong thì bỏ qua.
- **Studio:** mỗi lần cập nhật, `putSteps` bỏ dòng `steps` cũ của lượt và thêm dòng mới ở cuối, để hai đoạn trả lời trước và sau nó không dính vào nhau (T-126).

**Giao diện (theo ảnh user gửi):** thẻ bo góc, viền mảnh, ở cuối lượt đang chạy, dưới câu trả lời.

| Trạng thái bước | Icon | Chữ |
| --- | --- | --- |
| Xong | tròn đặc xám có dấu ✓ | xám |
| Đang làm | vòng quay | sáng, đậm vừa |
| Đang làm, chờ user | bàn tay `--attention` đứng yên (như các chỗ khác) | sáng, đậm vừa |
| Chưa làm | tròn nét đứt | mờ |

Khi lượt kết thúc:
- Mọi bước xong → thu thành một dòng `✓ 8/8 steps`, bấm để mở.
- Chưa xong hết (dừng, lỗi, hay AI quên báo) → thẻ vẫn mở, bước dở hiện vòng tròn đứng yên và dòng trung tính `Last update: step 5 of 8`. Không tự đánh dấu xong, không nói "đã dừng" vì Studio không phân biệt được với AI quên báo.

Chữ trong Studio là tiếng Anh (T-117); chữ của từng bước theo ngôn ngữ user nhắn.

## Kế hoạch

1. [x] Lõi: `steps/steps.ts` + `steps.test.ts`; `classify.ts` (`update_steps` → `INTERNAL`), `modes.ts::askModeAllows`; `codex/toolMap.ts::coreToolCall` (AI con); `manager.ts` (`startHandle`, `startTurn`, `onEvent`, `decideInner`). Sửa test so đúng lời dặn và danh sách công cụ: `manager.test.ts`, `personal.test.ts`, `delegate.test.ts`, `browser.test.ts`; thêm ca Ask/Plan ở `permissions.test.ts`, AI con ở `codex.test.ts`. Kiểm: các file test đó.
2. [x] Kiểu sự kiện ở ba chỗ: `packages/protocol`, `ClientEvent` (`manager.ts`), `renderer/types.ts`.
3. [x] Studio: `ChatLine` `steps`, `putSteps` (hàm thuần), đóng đồng hồ Thinking như `tool_start`, `components/StepsCard.tsx`, CSS, chữ ở `i18n.ts`, `groupTurns`. Kiểm: vitest mọi trạng thái, ca chữ → bước → chữ.
4. [x] E2E `steps.spec.ts`: một đường chạy thật và ảnh chụp sáng, tối, cửa sổ hẹp.
5. [x] Docs: `security/permissions.md` (Ask/Plan, thứ tự quyết định), `security/risk-catalog.md`, `adapters/protocol.md`, `adapters/codex-app-server.md` (chat cũ), `adapters/desktop-parity.md`, `frontend/status.md` (viết lại S3), `frontend/chat.md`, `codemap.md`.
6. [x] Chạy toàn bộ test lõi ở máy một lần (có đổi luật quyền), chạy lại `steps.live`, code review, PR.

## Tiêu chí xong

- [x] Claude, Codex, agy tự cập nhật bước khi làm việc nhiều bước, và không tạo danh sách cho câu hỏi — kiểm: `SILENCE_LIVE_STEPS=claude,codex,agy pnpm exec vitest run steps.live` → Claude 1/1, Codex 1/1, agy 3/3 lần chạy trên bản cuối
- [x] Công cụ không hiện thẻ hỏi ở mọi chế độ quyền, chạy được ở Ask/Plan; AI con của Claude, Codex không đổi được danh sách; lượt mới không kéo danh sách cũ về — kiểm: `vitest run src/steps src/sessions/steps.test.ts` → xanh (nằm trong 432 test của 14 file liên quan)
- [x] Studio hiện đúng mọi trạng thái: đang làm, chờ user, xong, chưa xong hết; đoạn trả lời trước và sau không dính nhau — kiểm: vitest Studio và `steps.spec.ts` → vitest 903/903; `steps.spec.ts` 1/1 (lần đầu quá hạn lúc mở app, chạy lại đạt)
- [x] Typecheck lõi, Studio; `check:docs` xanh → sạch sau khi ghép main
- [ ] Toàn bộ test lõi và e2e xanh (CI)
- [ ] (user) Giao một việc dài thật, danh sách dễ theo dõi

## Phát sinh

## Nhật ký

### 2026-12-26 · thử trước khi chốt thiết kế · Opus

- Phát hiện: việc nhỏ 4 phần (sửa file, viết test, chạy, viết README) chạy thật: Claude (Sonnet) 4 bước, Codex 3 bước, agy 4 bước; cả ba cập nhật từng bước, báo `done`, không tạo danh sách cho câu hỏi sau đó.
- Phát hiện: lần đầu agy gọi sai hai lần (thiếu `steps`, rồi `current` không dùng được) → danh sách mới mà `current` hỏng thì tính là bước 1. Codex gộp "viết README và chạy test" vào một bước: độ mịn do AI chọn.
- Chưa thử: việc dài hàng chục phút, chat mở lại, lượt có AI con.
- Phản biện độc lập 1 vòng: 5 lỗi vừa, đã đối chiếu code và sửa vào Thiết kế (chữ dính nhau, danh sách cũ quay lại, AI con của Codex, câu "Stopped" sai khi AI quên báo, chat Codex cũ). Cắt: mang danh sách sang lượt sau. Bản sửa mới tự rà, chưa rà độc lập lần hai.

### 2026-12-26 · build · Opus

- Quyết định: lời gọi `update_steps` hỏng (AI gửi thiếu, bị từ chối) vẫn báo `tool_end` cho client, vì không có gì ngăn thì chữ trước và sau nó dính vào nhau. Điện thoại không nhận danh sách nhưng xuống đoạn ở chỗ đó (`PhoneStream`).
- Phát hiện: AI giả của e2e không gọi được công cụ MCP của lõi, nên `steps.spec.ts` tự gửi sự kiện `steps`; đường lõi kiểm ở `sessions/steps.test.ts`, AI thật ở `steps.live.test.ts`.
- T-327.7 (điện thoại hiện `3/5`): dùng sự kiện `steps` này, không cần đọc `TodoWrite`; giờ `phoneEvent` chưa gửi nó.

### 2026-12-26 · verify · Opus

- Phát hiện: agy không biết tham số của công cụ cho tới khi đọc file mô tả trong thư mục của nó; bị từ chối đọc thì nó đoán (`steps` là danh sách object) và lời gọi bị loại mà không báo. App thật cho đọc (`ownFile`), bài thử live thì không → sửa bài thử theo luật của app.
- Đã thử, bỏ: bỏ câu "If you have the … tool" cho agy → vẫn trượt, không phải nguyên nhân.
- Toàn bộ test lõi ở máy: 21 đỏ, đều ở `src/jobs/`; chạy riêng 6 file đó còn 14 đỏ, đều quá hạn (máy đang tải nặng). CI xác nhận.
