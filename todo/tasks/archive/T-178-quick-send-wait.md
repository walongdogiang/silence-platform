---
id: T-178
title: Gửi tin ngay khi lượt trước vừa xong vẫn chờ ~3 s
type: fix
status: done
phase: verify
area: [core]
size: S
model: opus
depends: []
branch: fix/T-178-quick-send-wait
pr: 264
created: 2026-12-09
updated: 2026-12-10
---

## Ý bạn

- 👤 **Yêu cầu:** làm T-178, tự rà đề xuất tới khi tối ưu, không còn rủi ro rồi làm luôn tới merge, không hỏi.
- Nguồn: phát sinh T-163 (đo 2026-12-09); chat "/todo task next" · 2026-12-10

## Mục tiêu

Gửi tin liền sau khi AI vừa trả lời không phải chờ lõi chụp xong cuối lượt trước (~1–3 s), mà không phá thứ tự `chat.jsonl` (rewind/fork cắt ở bản ghi `user`) và không để bản chụp cuối lượt trước lẫn sửa của lượt mới.

## Tái hiện

Repo 621 file, AI giả: gửi liền 3.3 s, nghỉ 4 s rồi gửi 0.2–0.6 s. `startTurn` chờ `s.closing` (chụp đầu lượt trước nếu chưa xong + chụp cuối + so sánh + ghi `turn_files`/`turn_end`) trước khi gửi.
Test tái hiện: `manager.test.ts` "a quick send on the same CLI does not wait…" — đỏ trước (treo 30 s vì `session.prompt` chờ đóng lượt), xanh sau.

## Thiết kế

- **Đã chốt (a):** gửi không chờ khi cùng CLI, cùng phiên CLI đã nhận tin của lượt trước (`inSync`); đổi model/effort vẫn đi nhanh (`setModel` của cả ba CLI giữ phiên). Khi đó delta chắc chắn rỗng nên không cần đọc `chat.jsonl`. Bản ghi `user` chờ `turn_end` lượt trước, các bản ghi sau xếp hàng sau nó (`chatGate`), bản chụp đầu lượt chờ cả hai; `decide` vốn giữ tool call đầu tới khi có bản chụp (T-163) nên AI không sửa được gì trước khi bản chụp cuối lượt trước xong. Cả ba CLI đều `decide: "callback"`; CLI khác vẫn chờ chụp trước khi gửi như cũ.
- **Đã chốt (b):** bản chụp dùng index tạm chép từ index của repo thay vì index rỗng: `git add -A` chỉ băm file đổi (bash: 550 → 120 ms trên 621 file; repo này 150–270 → 70 ms). An toàn: mtime bản chép lùi 2 s (racy git chỉ kiểm nhiều hơn); có file assume-unchanged/skip-worktree thì dùng index rỗng; tắt `core.splitIndex`, `core.fsmonitor` cho lệnh `add`. Cây giữ đúng bit thực thi của file trong repo (`core.filemode=false` trên Windows làm index rỗng mất bit 755 — phát hiện khi đo).
- **Đã chốt (c):** chụp `<n>-end` không chạy dọn bản chụp (dọn theo lượt, đã làm ở chụp đầu lượt): bớt 1–2 lệnh git trên đường chờ.
- **Đã thử, bỏ:** chỉ tối ưu git (b, c) — đo bằng node trên repo test: đóng lượt ~700 ms cả trước và sau, phần lớn là ~10 lần gọi git × ~60 ms; không đủ, nên làm (a).
- **Đã thử, bỏ:** điều kiện nhanh "cùng CLI và `!fresh`" — sau rewind có điểm resume trong chat nhiều AI thì phiên CLI có thể chưa thấy lượt của AI khác, delta không rỗng. Thay bằng cờ `inSync`, xoá ở mọi lần khởi động phiên CLI (`startHandle`).
- **Chấp nhận:** sửa của hook `UserPromptSubmit` của Claude trong lúc lượt trước đang đóng có thể vào bản chụp cuối lượt trước (giống rủi ro đã chấp nhận ở T-163). Chat mở qua bản cũ của lõi có cây chụp không gồm file tracked-mà-ignored / bit 755: lượt nối giữa bản cũ và mới (backfill sau crash) có thể báo vài file "đổi" một lần.

## Kế hoạch

1. [x] Test tái hiện đỏ — `manager.test.ts` (T-178)
2. [x] `manager.ts::startTurn` nhánh `quick`, `inSync`, `gateChat`, `startSnapshot(after)`
3. [x] `snapshot.ts::seedIndex` + bỏ dọn ở `-end`; test racy / assume-unchanged / cây như index rỗng
4. [x] Docs: `docs/adapters/protocol.md` (điểm hoàn tác đầu lượt), `docs/codemap.md`

## Tiêu chí xong

- [x] Test tái hiện: đỏ trước, xanh sau — kiểm: `vitest run src/sessions/manager.test.ts -t T-178` → đỏ (timeout 30 s) trước sửa, xanh sau
- [x] Thứ tự `chat.jsonl` giữ `turn_end N` trước `user N+1`; tool call đầu lượt mới chờ bản chụp — kiểm: cùng test trên
- [x] Bản chụp với index chép đúng như index rỗng, bắt được sửa ở file assume-unchanged/skip-worktree — kiểm: `vitest run src/git/snapshot.test.ts` → 12 pass; bỏ guard thì test assume-unchanged đỏ
- [x] Typecheck + test lõi xanh — kiểm: `pnpm --filter @silence/core typecheck` sạch; `pnpm --filter @silence/core test` → 45 file, 556 pass, 13 skip
- [x] Studio thật (Playwright, AI giả, repo 621 file, kịch bản tạm không commit): gửi tin ngay khi vừa có trả lời → có trả lời sau 120–370 ms (6 lần × 4 vòng); bản `main` cùng kịch bản 1.2–1.4 s

## Nhật ký

### 2026-12-10 · build/verify · Opus
- Phát hiện: test racy (sửa cùng cỡ ngay sau khi ghi index) không đỏ khi bỏ lùi mtime — NTFS có mtime ns nên git vẫn thấy; giữ lùi mtime cho FS mtime thô.
- Đo node, repo 621 file, chụp đầu + cuối: cũ ~710 ms, mới ~700 ms (phần git, trước khi làm (a)); sau (a) gửi liền không còn chờ phần này.

### 2026-12-10 · verify trên Studio · Opus
- Phát hiện: tin thứ hai của chat mới vẫn chậm (~1.1 s) vì Studio gửi model "opus" ở lượt 1 rồi bỏ model ở lượt 2 → bị coi là đổi model → đường chậm. Sửa: đổi model/effort không ép chờ.
- Phát hiện: 1 lần trong ~20 lần chạy e2e, một lượt treo "Working" (bản có dòng debug); 14 lần sau không lặp lại, chưa rõ nguyên nhân — ghi Phát sinh.

## Phát sinh

- Một lần treo lượt khi gửi liền (e2e, ~1/20, chưa tái hiện lại): theo dõi; nếu gặp trên Studio thật thì mở việc fix kèm audit của chat đó.
