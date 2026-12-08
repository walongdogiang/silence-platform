---
id: T-163
title: Tin tới AI chậm vì chụp điểm hoàn tác bằng git mỗi lượt
type: feature
status: todo
phase:
area: [core]
size: M
model: opus
depends: []
branch:
pr:
created: 2026-12-08
updated: 2026-12-08
---

## Ý bạn

- 🤖 **Đề xuất:** bớt số lần chạy git mỗi lượt (phát sinh T-159).
- 🤖 **Cảnh báo:** sau khi đo (phản biện), cắt lần gọi chỉ giảm ~40%; hướng mạnh hơn là gửi tin song song với lúc chụp.
- 👤 **Chọn:** đo trước rồi làm song song.
- Nguồn: chat «T-159 stop e2e» (`local_` phiên 51ff4119) · 2026-12-08

## Mục tiêu

Bấm Gửi thì tin tới AI gần như ngay, không mất điểm hoàn tác của lượt. Opus vì chạm luồng xin phép (giữ lệnh đầu tiên của AI tới khi chụp xong) với cả 3 AI.

## Bối cảnh (số đo 2026-12-08, máy đang chạy 3 chat song song)

- Trước khi gửi tin, `manager.ts::startTurn` chờ `s.closing` (chụp cuối lượt trước + so sánh, `sessions/turnFiles.ts`) rồi `takeSnapshot` (`git/snapshot.ts`): ~18 lần chạy git nối tiếp.
- Bản sao repo 5ilence (582 file): chụp đầu lượt 4–7 s (7 git), cuối lượt + so sánh 6–10 s (11 git). Một lần git rỗng 0.2–0.9 s: chi phí chủ yếu là khởi động git. Dùng lại index của repo cho index tạm: không nhanh hơn rõ.
- Một lần `git add` quá hạn 30 s (`GIT_TIMEOUT_MS`): lượt chạy không có điểm hoàn tác, không ai được báo (thấy một lần).
- Repo test e2e một file: 2.6–7.5 s mỗi lượt (T-159 đã nới hạn chờ test lên 20 s).

## Phạm vi

**Làm, theo thứ tự:**
1. Đo trên app thật: lõi ghi số ms của từng bước chụp (đầu lượt, cuối lượt) vào nhật ký/trace; dùng vài ngày. Nếu chờ thật < ~1 s thường xuyên → chỉ làm bước 3, dừng.
2. Gửi tin cho AI ngay, chụp đầu lượt song song; lệnh đầu tiên AI xin chạy (qua `decide`) chờ tới khi chụp xong. Kiểm trước: mọi lệnh sửa file của Claude, Codex, agy đều đi qua lõi trước khi chạy (Claude: hook PreToolUse; Codex/agy chưa kiểm). AI nào không đảm bảo → giữ cách chụp xong rồi mới gửi cho AI đó.
3. Chụp hỏng hoặc quá hạn → báo trong chat ("lượt này không hoàn tác được code"), không im lặng.

**Không làm:** đổi cách lưu điểm hoàn tác (vẫn ref git `refs/silence/snap/…`); cắt bớt lần gọi git chỉ làm nếu rẻ và đi kèm.
