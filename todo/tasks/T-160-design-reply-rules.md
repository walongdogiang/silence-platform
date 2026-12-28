---
id: T-160
title: Hướng dẫn cho agent: skill todo, phan-bien, chạy thử Studio, nhắc khi chat lẫn việc
type: chore
status: todo
area: [agent-kit]
size: M
model: opus
model-build: sonnet
depends: []
created: 2026-12-28
updated: 2026-12-28
---

## Ý bạn

- 👤 **Hỏi:** "xem các task trong todo có thể gộp lại với nhau được không, để làm tiện hơn, đỡ mất công chia việc"
- 🤖 **Đề xuất:** gộp T-160, T-092, T-077 vì cùng sửa một chỗ; phần nào bị kẹt thì tách ra, không để cả nhóm chờ.
- 👤 **Chọn:** "Gộp cả 9 nhóm" · 2026-12-28
- 👤 **Hỏi:** "có thể gộp các việc nào lại chung với nhau để làm chung 1 lần"
- 🤖 **Đề xuất:** gộp thêm T-071, T-108, T-158 vì cùng sửa hướng dẫn và script nhắc việc cho agent.
- 👤 **Chọn:** "ghi cả 4 nhóm vào danh sách việc" · 2026-12-28

## Mục tiêu

Sửa hướng dẫn cho agent (skill `todo`, `phan-bien`, skill chạy thử Studio, `CLAUDE.md`) và hook nhắc việc trong một PR, user duyệt một lần (`.claude/skills/` thuộc `highRiskPaths`). Phần hook (T-071) lớn nhất: ở pha design thấy PR quá to thì tách nó ra.

## Phạm vi

### T-160

Pha design của skill `todo`: quyết định kiến trúc / bảo mật / khó hoàn tác thì tự chạy phản biện độc lập (subagent chỉ nhận bài toán + dữ kiện, phần "Phản biện độc lập" của `/phan-bien`) trước cổng duyệt, thay vì chờ user bảo "rà lại" nhiều lần (T-152: 3 lần tự rà vẫn sót 2 lỗ, phản biện độc lập tìm ra)

### T-092

Pha design của skill `todo`: việc thêm hoặc đổi tính năng thì tra công cụ đa AI có sẵn (T3 Code, Orca…) và CLI của cả ba hãng (Claude qua `/search-claude`, Codex, agy) trước khi đưa phương án, để không làm lại thứ đã có ([ADR 0007](../../docs/adr/0007-multi-ai-orchestration.md); viết lại 2026-12-03, trước đây đối chiếu danh mục clone desktop)

### T-077

#### Ý bạn

- 👤 **Muốn:** đọc lại task là nhớ vì sao mình đề xuất — tóm đủ ý đã trao đổi, không cần từng chữ
- 👤 **Yêu cầu:** ghi dạng hội thoại 👤/🤖, đầu mỗi lượt có hành động (hỏi, yêu cầu, chọn…), ngoặc kép cho lời mình
- 👤 **Yêu cầu:** câu trả lời của agent có cấu trúc, chia phần, thân thiện, không hàn lâm, không dài dòng, ít icon, ít chi tiết kỹ thuật — để mình chịu đọc và không sót ý quan trọng
- 🤖 **Đề xuất:** làm ngay phần không bị khoá (mẫu task, memory); phần sửa kit để sau đóng băng; ngoặc kép chỉ cho câu nguyên văn
- 👤 **Chọn:** dòng ➡️ **Tiếp:** luôn hiện sau 🏁, kể cả khi bước tiếp chỉ là việc kế trong danh sách
- 👤 **Chọn:** "Sửa ngay bây giờ" phần dòng ➡️, không chờ hết đóng băng; dòng đó "giống như thông báo đã kết thúc task và có thể mở chat mới" · 2026-11-29 → đã làm ở PR `chore/next-line-always`
- Nguồn: chat «Ngữ cảnh task trong todo» (`local_8bcbb06a`) · 2026-11-28

#### Mục tiêu

Phần sửa kit còn lại sau PR #109, #110 (kit đóng băng tới khi T-033 xong). Xong thì: mọi việc mới đều có ý user, câu trả lời agent theo một bộ luật viết chung, và cuối mỗi việc xong luôn biết bước kế.

#### Phạm vi

**Làm:**
- Skill `todo` → **Thêm việc**: bắt điền mục "Ý bạn" (mẫu đã có); việc chỉ một dòng thêm đuôi `· ý: …`.
- Luật viết chung cho mọi câu trả lời đã chuyển sang output style `Readable` (T-093, `~/.silence/plugin/output-styles/readable.md`); memory `reply-readability` đã gỡ. Phần còn lại ở đây chỉ là của repo: bỏ khỏi `cards.md` → **Nguyên tắc viết**, `CLAUDE.md` và `phan-bien` những dòng trùng với style (giữ khung thẻ, icon chú ý, dòng trạng thái); rút gọn đầu ra của `phan-bien`.
- ~~`CLAUDE.md` → **Kết thúc lượt** và `cards.md` → 5: dòng `➡️ **Tiếp:**` luôn có sau `🏁`, không chỉ khi khác mặc định.~~ Đã làm sớm 2026-11-29 (PR `chore/next-line-always`).

**Không làm:** điền lại "Ý bạn" cho việc cũ (tốn usage; chỉ làm khi user nhờ từng việc).

#### Ví dụ mẫu dòng ➡️

Khung: `➡️ **Tiếp (nơi làm, model):** việc bạn cần làm → mã việc: việc đó là gì bằng lời thường, vì sao làm.` Lối rẽ khác chỉ thêm khi thật sự có. Ghép từ mẫu ở `cards.md` → 5 (nơi làm trong nhãn in đậm, mở bằng hành động) và yêu cầu đọc là hiểu (2026-11-28).

Việc kế bình thường:

> 🏁 Đã xong T-031: lõi nhận fs.* và terminal> ➡️ **Tiếp (chat mới, Opus):** gõ `/todo` → T-032: chuyển lịch sử chat, quay lui, rẽ nhánh sang lõi mới, để bỏ được Engine Rust.

Việc kế có điều cần biết, có lối rẽ:

> 🏁 Đã xong T-038: chốt cách Claude trong app chạy giống terminal> ➡️ **Tiếp (chat mới, Opus):** gõ `/todo` → T-006: liệt kê những gì app còn gọi qua Engine Rust cũ, để biết phần nào chuyển sang lõi mới. T-074 vừa hết bị chặn; muốn làm trước thì nói "làm T-074".

Nên làm tiếp ngay ở chat này:

> 🏁 Đã xong: tìm ra vì sao thẻ xin quyền không hiện> ➡️ **Tiếp (chat này):** nói "sửa đi" → sửa lỗi vừa tìm ra, khi còn nhớ rõ nguyên nhân.

Hết việc trong Next:

> 🏁 Đã xong T-035: xoá code Rust cũ> ➡️ **Tiếp (chat mới):** gõ `/todo` → Next đã trống; chọn việc từ Later để làm tiếp.

### T-108

Mở rộng skill `phan-bien` thêm chế độ chấm điểm (không tạo skill mới vì trùng): phạm vi dự án / chức năng / ý tưởng, mỗi phạm vi một danh sách dữ kiện phải thu trước khi chê; thang chấm cố định có mốc; lưu lịch sử chấm để thấy xu hướng; chấm cả dự án qua subagent độc lập (có thể `delegate` khác hãng); mỗi lỗi thành dòng todo hoặc ghi "chấp nhận"

### T-158

Skill dự án "chạy/kiểm Studio" (Playwright, `docs/testing-e2e.md`) để skill `run` có sẵn của Claude Code chọn Playwright thay vì tự mở app hay điều khiển máy; thêm hook chặn computer use với Studio chỉ khi Claude vẫn dùng sai chỗ từ lần thứ hai (phát sinh T-154)

### T-071

Nhắc khi chat lệch việc, hỏi khi sửa trùng file chat khác đang sửa dở (đã gộp T-023).

#### Mục tiêu

Một chat dễ trôi sang việc thứ hai: context phình, commit lẫn file, việc mới kế thừa giả định của việc cũ. Agent cần nhận ra lúc chat lẫn việc và đưa lựa chọn cho user (chat mới / làm ở đây / thêm vào `todo/`). Agent chỉ hỏi, không tự chặn, không chọn thay user.

#### Phạm vi

**Làm** (phương án c, user đã chọn ngày 2026-11-27: luật + hook, hai lớp bổ sung cho nhau):
- **Luật (phần ngữ nghĩa):** thêm vài dòng vào `CLAUDE.md`. Trước khi làm, agent xét tin nhắn có thuộc việc phiên này đang giữ không; nếu không thì đưa ba lựa chọn trên theo thẻ ở `.claude/skills/todo/cards.md`. Tiếp nối việc vừa làm (sửa lỗi vừa tìm ra, vòng lặp tiếp, "ok làm đi") thì không hỏi.
- **Hook "ngoài vùng" (tín hiệu cứng):** PostToolUse Edit/Write sửa file ngoài vùng của việc đang giữ (`claim --areas` đã ghi vùng vào sổ) thì chèn lời nhắc để agent hỏi user. Có thể thêm: transcript quá dài thì gợi ý mở chat mới.
- **Mỗi lần lệch chỉ hỏi một lần.** User chọn "làm ở đây" thì ghi vào sổ, không hỏi lại cho glob/file đó trong phiên.
- Không có việc nào đang giữ thì hook im lặng.

**Không làm:** hook gọi LLM để chấm từng tin nhắn (tốn thêm một lượt gọi model và 1–3 giây mỗi tin, trùng việc agent chính đã đọc); tự chặn công cụ.

#### Đọc trước

- `scripts/todo-hook.mjs` → `handle()` nhánh `post` + EDITS; `scripts/todo-claims.mjs` → `claim --areas`, `heartbeat`.
- `.claude/settings.json` → `hooks.PostToolUse`.
- Cần kiểm tài liệu chính thức của Claude Code: PostToolUse có trả `hookSpecificOutput.additionalContext` cho agent không (nếu không thì dùng `decision: "block"` + `reason`, hoặc đẩy lời nhắc sang UserPromptSubmit).

#### Bối cảnh

- Gần với T-023 (nhật ký sửa file, hỏi khi sửa trùng file *giữa các chat*); việc này là lệch phạm vi *trong một chat*. Ở pha design xem có dùng chung nhật ký sửa file không.
- App Claude desktop đã có thẻ "New session / Do it here" theo phán đoán của model; CLI thì không có. Luật trong `CLAUDE.md` phủ cả hai.
- Đụng `CLAUDE.md` và `.claude/settings*` → thuộc loại phải hỏi (AGENTS.md → Tự chủ); cổng duyệt của việc này phủ phần đó.

#### Phần gộp từ T-023: hỏi khi sửa trùng file

Thiết kế cùng nhau: hook "ngoài vùng" ở trên dựa vào `claim --areas`, còn ý 10 dưới đây đổi nó thành tuỳ chọn và lấy vùng thật từ nhật ký sửa file. Làm nhật ký trước, hai hook cùng dùng.

##### Mục tiêu

Trước khi agent của một chat sửa một file mà chat khác đang sửa dở (chưa vào `origin/main`, chat đó hoạt động < 2 giờ), Claude Code dừng lại hỏi user. Nhật ký "chat nào đang sửa file nào" do máy ghi, không nhờ agent khai. Phần 2 của hướng b (user chọn 2026-11-25; thiết kế ở T-020 → Thiết kế, ý 1, 2, 3, 8, 10).

##### Phạm vi

**Làm:**
- Ý 1 — PostToolUse Edit/Write/MultiEdit/NotebookEdit ghi `{chat, worktree, file, giờ}` (dựa trên chủ worktree của T-020, `scripts/todo-hook.mjs` → `post`).
- Ý 2 — PreToolUse cùng các công cụ: file đang được chat khác sửa dở → `ask` kèm chat nào, lúc nào. Chỉ trùng **file**, không trùng ý.
- Ý 3 — bù file sửa bằng shell: mỗi lượt đọc `git status --porcelain` của worktree chat đang làm.
- Ý 8 — loại trừ file việc nào cũng sửa (`todo/README.md`, `todo/DONE.md`).
- Ý 10 — `claim --areas` thành tuỳ chọn; vùng thật từ ý 1 + 3.

**Không làm:** chặn hẳn (chỉ hỏi); xung đột ý nghĩa giữa hai file khác nhau; lệnh user tự gõ ngoài Claude.

Lưu ý khi làm: hook PreToolUse cho Edit/Write chạy mỗi lần sửa file (~200 ms) — đo lại; [ADR 0006](../../docs/adr/0006-session-coordination.md) → Chủ worktree theo chat.
