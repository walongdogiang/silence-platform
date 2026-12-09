---
id: T-180
title: Tìm kiếm toàn văn mọi chat
type: feature
status: in-progress
phase: build
area: [core, studio]
size: M
model: opus
model-build:
depends: []
branch: feat/T-180-chat-search
pr:
created: 2026-12-09
updated: 2026-12-09
---

## Ý bạn

- 👤 **Muốn:** tìm trong câu hỏi của user và câu trả lời của AI ở mọi chat, kể cả chat đã lưu trữ; bấm kết quả mở chat và cuộn tới đúng đoạn (ý tưởng từ buổi xem ShanFlow).
- 👤 **Yêu cầu:** tự thiết kế, tự rà tới khi hết lỗ hổng rồi làm luôn, tự merge khi CI xanh.
- Nguồn: chat điều phối T-174 / T-180 · 2026-12-09

## Mục tiêu

Ô Search ở lịch sử hôm nay chỉ khớp tiêu đề và dòng xem trước. Xong việc: gõ một cụm từ thì thấy cả những tin nhắn (của user hoặc AI) chứa nó, có đoạn trích tô đậm chỗ khớp; bấm vào thì mở chat đó và cuộn tới tin đó.

## Phạm vi

**Làm:** RPC lõi `session.search` đọc `chat.jsonl`; kiểu ở `packages/protocol`; mục "Messages" trong panel lịch sử; cuộn + tô sáng trong `ChatPane`.
**Không làm:** tìm trong output tool, tóm tắt, phiên Claude desktop/terminal (nhóm External), chat của thư mục khác; tìm theo regex hay nhiều từ rời nhau.

## Đọc trước

- Kho chat: `packages/core/src/store/chatLog.ts` (`ChatRecord`), `store/jsonl.ts`.
- Đếm tin như Studio: `sessions/manager.ts` → `turnAfter` (thứ tự các số turn khác nhau của bản ghi `user`).
- Panel: `apps/studio/src/renderer/components/ChatHistoryPanel.tsx` (`groupThreads`); mở chat `App.tsx` → `selectThread`; lượt trong chat có `data-turn` (`ChatPane.tsx`).

## Thiết kế

**Đã chốt (tự quyết, rà 3 vòng):**

- **RPC** `session.search { query, session_ids?, limit? }` → `{ hits, truncated }`. Mỗi hit: `session_id`, `msg` (số thứ tự tin user, 0-based, như Studio đếm; −1 = không ghép được), `role` (`user` | `assistant`), `before` / `match` / `after` (đoạn trích đã gộp khoảng trắng), `ts`. `PROTOCOL_VERSION` 0.1.25.
- **Phạm vi tìm:** Studio gửi `session_ids` = các chat đã bắt đầu của thư mục đang mở (kể cả đã lưu trữ), nên kết quả luôn mở được và khớp phạm vi danh sách. Không gửi → lõi tìm mọi chat trong `<dataDir>/chats`.
- **Khớp:** cả cụm (không tách từ), không phân biệt hoa thường và **không phân biệt dấu** ("sua loi" khớp "Sửa lỗi"; `đ` → `d`). Tối thiểu 2 ký tự, tối đa 200. Chỉ bản ghi `user` và `assistant`.
- **Giới hạn:** tối đa 3 hit mỗi chat, mặc định 50 hit (tối đa 200); vượt thì `truncated: true`. Chat mới hoạt động nhất trước; trong một chat theo thứ tự tin.
- **Hiệu năng:** cache theo chat, khoá bằng `mtime + size` của file: chỉ đọc lại chat đã đổi. Cache giữ chữ gốc + chữ đã gấp (fold) của từng tin; bản đồ vị trí chỉ tính cho tin có hit. Đọc tối đa 8 file song song. Dòng hỏng hoặc dở (ghi bị cắt) bị bỏ qua, file không đọc được bị bỏ qua, không ném lỗi.
- **UI:** ô Search giữ lọc tiêu đề như cũ. Khi lõi chạy và từ khoá ≥ 2 ký tự: chờ 250 ms sau phím cuối, gọi RPC; câu trả lời cũ (đã gõ tiếp) bị bỏ. Dưới danh sách có mục **Messages** (đếm số hit): mỗi dòng = tên chat + nhãn `You` / `AI` + đoạn trích với chỗ khớp trong `<mark>`. Trạng thái: "Searching messages…", "No messages match", "Couldn't search messages", "Showing the first 50 matches".
- **Bấm hit:** mở chat như bấm dòng lịch sử (`selectThread`; chat lưu trữ được bỏ lưu trữ như hiện nay), rồi `ChatPane` cuộn tới lượt của tin user số `msg`; trong lượt đó tìm đoạn chữ chứa từ khoá (cùng cách gấp dấu) và đưa vào giữa màn hình. Không thấy ở lượt đó (lệch số tin) → tìm trong cả chat; vẫn không thấy → để nguyên. Lượt được tô viền copper ~2 s (`search-hit`). Mỗi lần bấm chỉ cuộn một lần.

**Đã thử, bỏ:** chỉ lọc ở renderer trên `thread.lines` (localStorage) — không phải nguồn sự thật, không gồm chat lõi chưa đồng bộ, và task yêu cầu đọc `chat.jsonl`. Đánh chỉ mục đảo ngược (inverted index) — thừa với lịch sử một người; quét chuỗi đã gấp trong cache đủ nhanh.

**Giới hạn đã biết:** chat mở lại mà lõi phải tạo phiên mới (`reopened: false`) có `chat.jsonl` mới; tin cũ chỉ còn trong Studio nên không tìm thấy qua RPC.

## Kế hoạch

1. [x] Protocol `SessionSearchParams/Hit/Result`, 0.1.25 — kiểm: typecheck lõi + Studio
2. [x] Lõi `store/chatSearch.ts` (`ChatSearch`, `fold`, `snippet`) + đăng ký `session.search` ở `core.ts`; test `chatSearch.test.ts` — kiểm: `pnpm --filter @silence/core test`
3. [x] Studio: `coreRoute.ts` PASS; `renderer/chatSearch.ts` (ghép hit ↔ thread, số tin → dòng); `ChatHistoryPanel` mục Messages; `App.tsx` mở + `hitReveal`; `ChatPane` cuộn + tô; i18n; CSS — kiểm: tsc + vitest Studio
4. [x] Docs: `docs/frontend/chat.md`, `docs/adapters/protocol.md`, `docs/codemap.md`, rule `frontend-shell.md` — kiểm: `pnpm check:docs`, `pnpm check:rules`
5. [x] E2E Playwright `apps/studio/e2e/search.spec.ts` — kiểm: `pnpm studio:e2e`

## Tiêu chí xong

- [x] Lõi tìm khớp không dấu / hoa thường trong tin user và AI, bỏ qua dòng hỏng, giới hạn mỗi chat và tổng, cache đọc lại khi file đổi — kiểm: `pnpm --filter @silence/core test` → 541 pass, 13 skip (lần chạy đủ: 540 pass + 1 đỏ ở danh sách method `jsonrpc.test.ts`, đã thêm `session.search`, chạy lại file đó xanh)
- [x] Typecheck lõi + Studio xanh — kiểm: `pnpm --filter @silence/core typecheck`, `pnpm --filter @silence/studio exec tsc --noEmit -p .` → không lỗi
- [x] Studio: ghép hit ↔ chat, đoạn trích tô, định vị cuộn — kiểm: `pnpm --filter @silence/studio test` → 507 pass
- [x] Gõ từ khoá → mục Messages → bấm → chat mở và lượt được tô — kiểm: `pnpm studio:e2e -- e2e/search.spec.ts` → 1 pass
- [x] Docs/rule hợp lệ — kiểm: `pnpm check:docs` → OK 30 file, `pnpm check:rules` → OK 6 rule
- [ ] (user) Thử trên lịch sử thật: gõ một từ nhớ trong câu trả lời cũ, bấm kết quả.

## Phát sinh

- Hit bị giới hạn 3 mỗi chat; chưa có "xem thêm trong chat này".
- Chat mở lại bằng phiên lõi mới (`reopened: false`) mất tin cũ khỏi kết quả (tin cũ chỉ còn ở Studio).

## Nhật ký

### 2026-12-09 23:30 · bước 5 · Opus
- Phát hiện: `App.tsx` đã có state `reveal` (cuộn DiffPane tới dòng) → state mới tên `hitReveal`.
- Phát hiện: e2e gõ tin ngay sau New Agent bị chat mới xoá ô nhập → test chờ tab thứ hai + màn chào rồi gửi lại tới khi tin hiện.
- Quyết định: `truncated` chỉ khi giới hạn tổng cắt bớt; giới hạn mỗi chat không tính.
