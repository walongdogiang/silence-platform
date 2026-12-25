---
id: T-334
title: Codex tìm web được trong chat
type: feature
status: done
area: [core]
size: S
model: opus
effort: high
depends: []
created: 2026-12-25
updated: 2026-12-25
---

## Ý bạn

- 👤 **Muốn:** dùng một AI trong 5ilence phải được chất lượng và sức mạnh như ở app gốc của nó, 5ilence chỉ thêm cấu hình và harness của app và của user (ý tóm lại, 2026-12-25).
- 🤖 **Cảnh báo:** tìm web của Codex đang tắt từ T-204 (agent tự chọn), trong khi agy tìm web được.
- 🤖 **Đề xuất:** a) bật, hiện từng lần tìm, đánh dấu chat đã đọc nội dung ngoài (khuyến nghị); b) bật mức `cached`; c) giữ tắt. Rủi ro: câu tìm kiếm có thể mang dữ liệu ra ngoài mà không hỏi trước.
- 👤 **Chọn:** đưa việc này vào `todo/` ("Bốn việc đầu"); phương án vẫn duyệt ở cổng.
- Nguồn: nghiên cứu [T-330](T-330-native-parity.md) · 2026-12-25

## Mục tiêu

Chat Codex tìm web như trong app Codex; mỗi lần tìm hiện trong chat và chat bị coi là đã đọc nội dung không tin cậy.

## Phạm vi

**Làm:** chat thường của Codex; spec adapter và spec quyền.
**Không làm:** việc vắng mặt (`jobs/codex.ts`), phiên con review.

## Đọc trước

- `backends/codex/index.ts` → `threadConfig` (`web_search: "disabled"`), `onNotify` (`webSearch` → `stopUndecided`); `toolMap.ts` → `itemStart`, `itemEnd`.
- [T-204](T-204-codex-mcp-websearch.md) → Đã chốt 1; `docs/security/permissions.md` → agy, thư mục dữ liệu riêng và `search_web` (cách agy đang được cho).

## Bối cảnh

- Tìm web của Codex chạy ở máy chủ OpenAI, app-server không gửi yêu cầu duyệt nào: lõi chỉ thấy sau khi đã tìm.
- Codex 0.178.0 có bốn mức: `disabled`, `cached`, `indexed`, `live` (kiểu sinh từ app-server); khác nhau ra sao thì chưa kiểm.
- Ask và Plan: Claude bị từ chối tìm web ở hai chế độ này; Codex nên theo cùng luật.
- Đụng `docs/security/` (`highRiskPaths`).

## Câu hỏi mở

- [x] User duyệt mức tìm và rủi ro ở cổng.

## Kết quả

PR 524. User chọn phương án a. Codex tìm web ở chat Agent, theo cài đặt của user trong Codex (mặc định: chỉ mục của OpenAI); tắt ở Ask, Plan, việc vắng mặt, chat không người trông, phiên phụ, và khi có luật deny hay ask về web. Đổi giữa Agent và Ask/Plan thì lõi mở lại phiên Codex, lệnh Codex đang chạy nền bị tắt. Chạy thật một lượt: tìm được.
