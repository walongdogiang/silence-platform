---
name: todo
description: Danh sách việc cần làm của repo (todo/README.md). Dùng khi user gõ /todo, hỏi việc tiếp theo / làm tiếp / đang làm gì dở / xem bảng việc, muốn thêm một việc hay tính năng vào danh sách, báo một việc đã xong, muốn làm tiếp ở chat này một việc đang dở ở chat khác, khi mọi tiêu chí của việc đang làm vừa đạt, hoặc khi phiên sắp kết thúc mà việc đang làm chưa xong.
argument-hint: "[add <mô tả> | done | log | resume T-xxx | release | doctor]"
---

# Danh sách việc (todo/)

- `todo/README.md` — mục lục, nhóm **Now** (việc đang làm, không giới hạn số lượng) / **Next** (có thứ tự, 3–7) / **Later** / **Ideas**, mỗi việc một dòng. Dòng `Mã tiếp theo: T-xxx` là bộ đếm mã.
- `todo/tasks/T-xxx-slug.md` — chi tiết việc (mẫu: `todo/tasks/_template.md`). Việc ở Later/Next cần hơn ~5 dòng mô tả mới có file; việc vào **Now** thì luôn có file.
- `todo/tasks/T-xxx-slug/` — thư mục **việc cha**: `README.md` (mẫu `_template-parent.md`) và các file việc con `T-xxx.k-slug.md`.
- [`reference.md`](reference.md) — đọc trước khi: xử lý dòng `[todo] …` về sự kiện của hook, ghi sự kiện tay, làm master (**Điều phối giữa các phiên**); **Chuyển giao**; **Việc cha / việc con**; **Bỏ việc**.
- `todo/tasks/archive/` — file của việc đã xong. Tra việc đã xong (kể cả việc một dòng, không có file): `git log origin/main --oneline --grep=T-xxx`, dòng commit có số PR. `todo/DONE.md` là nhật ký cũ tới 2026-12-22, **không ghi thêm** (mọi PR cùng sửa nó nên cứ một PR merge là các PR khác xung đột và chạy lại CI).
- **Sổ giữ việc** `scripts/todo-claims.mjs` (file `todo-claims.json` trong thư mục git chung, mọi worktree dùng chung, không commit): phiên nào đang giữ việc nào.
- Hook SessionStart (`scripts/todo-brief.mjs`) nạp sẵn: `[todo] Phiên này: <id>`, việc ở Now và ai giữ, việc tiếp theo kèm gợi ý model và effort. Hook UserPromptSubmit cập nhật lần hoạt động cuối và báo khi việc của phiên này đã bị chuyển sang chat khác.

Dạng dòng trong mục lục:

```
- T-014 Theo dõi PR ở khay · [chi tiết](tasks/T-014-pr-watch-tray.md)
- T-016 Mục 1.12 · blocked-by: T-014
- T-017 Sửa focus composer khi đổi tab
- T-070 Xoá Engine Rust · [chi tiết](tasks/T-070-remove-engine/README.md)
```

## Lệnh

| User gõ / nói | Làm |
|---|---|
| `/todo`, "việc tiếp theo", "làm tiếp", "xem bảng việc" | **Bảng** rồi **Việc tiếp theo** |
| `/todo add <mô tả>`, "thêm việc …" | **Thêm việc** |
| `/todo done`, "xong rồi" | **Đóng việc** |
| `/todo log`, "ghi lại rồi đóng chat" | **Ghi nhật ký** |
| `/todo resume T-xxx`, "làm tiếp T-xxx ở đây" | **Chuyển giao** ([`reference.md`](reference.md)) |
| `/todo release` | Trả việc phiên này đang giữ: `node scripts/todo-claims.mjs release T-xxx --session <id>`; việc vẫn ở Now, ghi Nhật ký trước |
| `/todo doctor` | `node scripts/todo-claims.mjs doctor`, rồi đề xuất cách sửa từng dòng; không tự sửa |

## Nguyên tắc

- Chỉ đọc `todo/README.md` rồi **đúng file của việc đang bàn**. Không mở các file task khác, trừ lúc **Tra việc cũ**.
- **Một phiên một việc; một việc một phiên.** Việc do phiên khác giữ thì không đụng (kể cả file task của nó); nói với user việc đó đang ở chat nào và hỏi có muốn **Chuyển giao** không. Không bao giờ tự lấy việc, kể cả khi phiên kia im lâu.
- Không tự xếp lại Next, không tự chuyển việc giữa các nhóm, không tự thêm/đóng việc khi user chưa nói: đề xuất kèm lý do rồi chờ user chọn rõ (AGENTS.md → Tự chủ).
- Mã `T-xxx` cố định, không dùng lại. Thứ tự ưu tiên là **vị trí** trong Next.
- File task link tới docs/ADR/backlog, không chép lại nội dung.
- Sửa `todo/` theo quy trình Git của repo. Thay đổi `todo/` của một việc (chuyển sang Now, tick, đóng) đi **trong PR của chính việc đó**; chỉ thêm/xếp việc (không làm ngay): chat đang làm một việc và **chưa mở PR** → gom vào PR của việc đó; đã mở PR → PR `chore/todo-…` riêng (CI ~30 giây; thêm commit vào PR code thì chạy lại cả CI); chat không làm việc nào → PR `chore/todo-…` riêng, tự merge khi CI xanh, báo một dòng.
- Trình bày cho user (việc tiếp theo, review đóng việc, dọn worktree, báo xong) theo **thẻ** trong [`cards.md`](cards.md): cùng khung, cùng thứ tự mục.
- **Dọn worktree** (hook đầu phiên in "Thư mục worktree có thể dọn"): chạy `node scripts/worktree-clean.mjs` (thêm `--dry-run` để chỉ xem), không hỏi, rồi báo một dòng `Đã dọn: …`. Script tự xoá thư mục + nhánh local khi đạt **cả 3** (T-167):
  1. Sạch: `git status --porcelain` rỗng (file ignored không tính).
  2. Không còn việc chưa lên main: không có commit ngoài `origin/main`, **hoặc** PR của nhánh đã MERGED và đầu nhánh đúng là commit cuối của PR đó (squash merge không để commit của nhánh trên main, nên chỉ xét `origin/main..HEAD` thì không bao giờ đạt).
  3. Không chat khác giữ (sổ chủ worktree, `todo-claims.mjs`), không ai mở lại thư mục sau lần cuối chủ trong sổ hoạt động, và không phải thư mục phiên này đang đứng.
  Thư mục còn sót sau khi chạy (script nói lý do) hoặc thư mục không còn là worktree (xoá thủ công nếu rỗng) → thẻ **Dọn worktree** (`cards.md` → 3), chỉ liệt kê những thư mục đó. Không bao giờ tự xoá thư mục chính của repo.
- **Ý tưởng sửa kit agent** (`CLAUDE.md`, `AGENTS.md`, skill, `scripts/todo-*.mjs`…) nảy ra khi làm việc: ghi thẳng một dòng `[kit]` vào Later (theo **Thêm việc**), không hỏi; báo một dòng.

## Bảng

In một khối code gọn, không dài hơn ~12 dòng:

```
NOW   T-002 Sửa điểm nhỏ sau chạy thử   build · ▓▓▓░░ 3/5 · PR #62 CI xanh · phiên này
      T-007 Lõi sống ở khay              design · phiên 1a2b3c4d, 2 giờ trước
NEXT  T-003 1.12 Pane dev server         feature M · Opus
      T-004 Ngôn ngữ đợt 2               docs M · Sonnet
      T-005 Ngôn ngữ đợt 3               ⛔ chờ T-004
LATER 13 việc · IDEAS 1
```

- Ai giữ việc: `node scripts/todo-claims.mjs list`. Việc ở Now hiện `phase`, thanh tiến độ = tiêu chí đã tick / tổng (5 ô), PR, phiên giữ. Việc ở Next hiện `type`, `size`, model và effort gợi ý (**Model và effort**).
- Việc có `branch` → `gh pr list --head <branch> --state all --json number,state,statusCheckRollup`, ghi ngắn (mở / CI xanh / CI đỏ / đã merge).
- Sau bảng tối đa 3 dòng **Gợi ý**, chỉ những dòng có thật: việc tiếp theo nên làm và lý do; việc vừa hết bị chặn; việc ở Now mà phiên giữ im hơn 2 ngày hoặc không ai giữ → hỏi làm tiếp ở đây hay thôi; việc có hơn ~7 tiêu chí → đề xuất tách.

## Việc tiếp theo

1. Phiên này đang giữ một việc (hook ghi "phiên này đang giữ") → đó là việc đang dở: mở file, đọc **Nhật ký** (mục mới nhất trước), **Kế hoạch**, **Tiêu chí xong**; nói đang ở đâu và bước kế, rồi làm tiếp.
2. Việc ở Now do phiên khác giữ → chỉ báo (chat nào, hoạt động lúc nào), không đụng.
3. Việc **đầu tiên trong Next** không bị `blocked-by` mã còn mở (dòng còn trong mục lục; mã con: dòng con chưa tick). Việc đó là việc cha → việc con kế tiếp (hook in sẵn `con k/n · tiếp: T-xxx.k`). Trình bày bằng **Thẻ việc** (`cards.md` → 1) rồi hỏi user có bắt đầu không; chưa có "bắt đầu" thì không làm.
4. Next trống → đề xuất 1–3 việc từ Later kèm lý do; không tự chuyển.

## Bắt đầu việc

1. **Nhận việc**: `node scripts/todo-claims.mjs claim T-xxx --session <id phiên này>`. Bị từ chối → báo đúng lý do script in ra, không làm. Khi đã biết sẽ sửa đâu (cuối `plan`), chạy lại kèm `--areas "<glob>,<glob>"`; script in cảnh báo trùng vùng → báo user.
2. Kiểm trùng: `git ls-remote origin "*T-xxx*"` và `gh pr list --search T-xxx --state open`. Có nhánh/PR rồi → hỏi user, không mở nhánh thứ hai.
3. Worktree mới cho việc: `node scripts/todo-claims.mjs worktree T-xxx --branch <type>/T-xxx-slug --session <id>` (skill `task-git` → Worktree), rồi chạy lại `claim` **trong** worktree đó để sổ ghi đúng worktree.
4. Chưa có file → tạo từ mẫu. Chuyển dòng sang **Now**; trong file đặt `status: in-progress`, `branch`, `updated`, `phase: design` (hoặc `plan` khi không có gì để thiết kế: chore/docs đơn giản, fix đã rõ nguyên nhân).
5. **Tự kiểm model** (mục **Model và effort**) trước khi bắt tay vào `design`/`plan`.
6. Việc `size: L` không vào Now khi chưa tách con: bắt đầu nó = chuyển sang dạng việc cha, pha design ra danh sách con ([`reference.md`](reference.md) → **Việc cha / việc con**).

## Vòng đời và cổng duyệt

```
design → plan → ⛔ CỔNG DUYỆT → build → verify → PR → CI xanh → squash merge (việc đã đóng trong PR)
```

| `phase` | Việc | Ghi vào file |
|---|---|---|
| `design` | Hiểu vấn đề, đọc code, đưa phương án a/b/c | Đọc trước, Bối cảnh, Tái hiện (fix) / Thiết kế (feature, research), Câu hỏi mở |
| `plan` | Chia bước nhỏ, mỗi bước có file → hàm và cách kiểm | Kế hoạch, Tiêu chí xong |
| `build` | Code theo từng bước | Tick bước, Phát sinh, Nhật ký |
| `verify` | Chạy kiểm của từng tiêu chí, mở PR, theo CI | Tick tiêu chí kèm kết quả (trước khi mở PR) |

**Cổng duyệt** là lần hỏi user duy nhất của một việc: đưa ra phương án đã chọn (hoặc a/b/c nếu còn chọn), Kế hoạch và Tiêu chí xong trong một tin. Trình bày bằng thẻ **Cổng duyệt** (`cards.md` → 6): mở đầu bằng **Khuyến nghị** (nên duyệt, sửa trước hay chưa nên làm, và vì sao), có **Cách giải quyết** bằng lời thường và dòng model · effort cho pha code (vd `Code: Sonnet · medium`). Câu hỏi mở phải hết trước cổng. User duyệt = đồng ý cho agent, **riêng việc này**: commit trên nhánh của việc, push nhánh đó, mở PR vào `main`, sửa CI, squash merge khi CI xanh và mọi tiêu chí không phải `(user)` / `(CI)` đã tick. Duyệt chỉ bao gồm điều đã nói ở cổng: AI soát PR lớn thấy PR nới quyền hay xoá dữ liệu ngoài điều đó thì vẫn hỏi (`task-git` → Merge).

Sau cổng, **chỉ dừng lại hỏi** khi:
- cần một quyết định sản phẩm mà Thiết kế chưa chốt;
- phải đổi phạm vi hoặc tiêu chí;
- một tiêu chí không đạt được, hoặc CI đỏ mà sửa đúng thì phải ra ngoài phạm vi;
- tiêu chí `(user, chặn)` chưa được user xác nhận.

Mọi thứ khác (việc ngoài phạm vi, ý tưởng, nợ kỹ thuật) ghi vào **Phát sinh**, không ngắt user.

- **Tra việc cũ** (pha `design`; việc không có file thì lúc lập kế hoạch): khi đổi hành vi hay thiết kế của phần đã có, tìm lý do cũ trước khi đưa phương án. Bỏ qua với code mới hoàn toàn và việc máy móc.
  1. `git grep -l "<tên hàm hoặc file>" -- todo/tasks/archive` → chỉ đọc mục Thiết kế và Nhật ký.
  2. `git log origin/main --oneline -8 -- <file>` → số PR ở cuối dòng; việc không có file trong archive thì `gh pr view <n> --json title,body`.
  3. Đọc tối đa 3 việc gần nhất với chỗ sắp sửa. Việc nào ảnh hưởng tới phương án thì ghi mã hoặc số PR vào **Đọc trước**. Muốn làm lại cách đã bị bỏ thì nêu điều gì đã khác.
- `type: research` dừng ở cuối `design`: kết luận vào Thiết kế, đề xuất ADR hoặc việc mới; không có build.
- Kế hoạch phải đủ để một phiên mới, chỉ đọc file task, làm được mà không thiết kế lại: *cái gì / ở đâu / ràng buộc / kiểm bằng gì*, không dạy cách code.
- `fix`: bước đầu Kế hoạch là test tái hiện lỗi, chạy thấy **đỏ** trước khi sửa.

## Model và effort

Agent không tự đổi được model hay effort (mức suy nghĩ: low | medium | high | xhigh); user chọn bằng `/model` và chỗ chọn effort của app. Hook in sẵn `model: Opus/high` (model/effort) cho việc tiếp theo (và cho việc ở Now theo pha hiện tại); khác nhau giữa hai pha thì `Opus/high, build Sonnet/medium`.

**Field trong file task** (ghi họ model, không ghi phiên bản — `/model opus` luôn là bản mới nhất):
- `model:` — model **tối thiểu** cho `design`/`plan` (pha cần suy nghĩ). Trống → suy theo bảng dưới.
- `model-build:` — tuỳ chọn, tối thiểu cho `build`/`verify`. Trống → như `model`.
- `effort:` — effort tối thiểu cho `design`/`plan`. Trống → theo model của pha: Opus **high**, Sonnet **medium** (bảng dưới).
- `effort-build:` — tuỳ chọn, tối thiểu cho `build`/`verify`. Trống → như `effort`; cả hai trống → theo model của pha build.

| Việc (khi field trống) | Model | Effort |
|---|---|---|
| Mặc định: feature, research, fix chưa rõ nguyên nhân, mọi việc size M/L không thuộc dòng dưới | **Opus** | **high** |
| Việc nhẹ: `type` chore/docs, hoặc fix `size: S` không còn câu hỏi mở | **Sonnet** được | **medium** |

- `xhigh` chỉ ghi tay: bảo mật/quyền, đồng bộ/race, thiết kế kiến trúc. `low` chỉ cho việc máy móc (đổi tên, sửa chữ).
- **Thêm việc**: điền `model:` theo bảng (effort để trống nếu khớp bảng); việc trông nhẹ nhưng thực ra là thiết kế kiến trúc/khó (vd "docs" viết lại kiến trúc) → ghi `opus` (và `effort: high`/`xhigh`), lý do một dòng trong Mục tiêu.
- **Cổng duyệt**: xem lại `model` / `model-build` / `effort` / `effort-build` theo thiết kế thật (Kế hoạch đủ chi tiết → `model-build: sonnet`, `effort-build: medium` để tiết kiệm quota); user duyệt cùng Kế hoạch, không hỏi riêng.
- **Đề xuất việc** (thẻ việc, cổng duyệt, dòng ➡️ Tiếp): ghi cả hai pha, vd `Đề xuất: Opus · high — Code: Sonnet · medium`.
- **Tự kiểm model** khi bắt đầu việc, khi vào `design`/`plan`, và khi nhận chuyển giao: so model đang chạy (thông tin phiên) với model tối thiểu của pha.
  - Pha `design`/`plan` mà đang chạy yếu hơn (Opus > Sonnet > Haiku) → **dừng trước khi làm**, một tin: việc gì, cần model nào, vì sao; "đổi bằng `/model …` rồi nhắn tiếp, hay vẫn làm bằng model này?". Chỉ làm tiếp khi user trả lời rõ.
  - Pha `build`/`verify` yếu hơn → cảnh báo một dòng, làm tiếp.
  - Effort: biết effort đang chạy (thông tin phiên) mà thấp hơn gợi ý → cảnh báo một dòng, làm tiếp; không dừng vì effort. Không biết thì bỏ qua.
- Đang chạy Sonnet mà việc hoá ra khó hơn dự kiến (cần thiết kế lại, bảo mật/quyền, đồng bộ, race) → nói một dòng, đề xuất đổi sang Opus và nâng `model:` (và `effort:`) trong file; làm tiếp nếu user không đổi.

## Chi tiết theo vòng đời

Không viết hết các mục ngay từ đầu; code sẽ đổi trước khi tới lượt làm.

| Lúc | Mục có trong file |
|---|---|
| Thêm vào Later/Next/Ideas | frontmatter (`type`, `size`, `area`), Mục tiêu, Phạm vi sơ bộ |
| `design` | + Đọc trước, Bối cảnh, Tái hiện hoặc Thiết kế, Câu hỏi mở |
| `plan` | + Kế hoạch, Tiêu chí xong |
| `build` / `verify` | tick bước và tiêu chí, Phát sinh, Nhật ký |

Mục không dùng thì xoá, không để mục rỗng.

## Tiêu chí xong

Viết ở `plan`, duyệt ở cổng. Mỗi dòng: `hành vi — kiểm: \`lệnh\`` (hoặc chỗ xem cụ thể trên UI). Không có dòng mơ hồ ("chạy ổn", "code sạch"). `fix` có dòng "test tái hiện lỗi: đỏ trước, xanh sau".

- Dòng `(user)`: user tự kiểm tay (vd chạy thử trên Studio thật). Không chặn merge; gom lại thành danh sách ngắn trong tin cuối. Chỉ `(user, chặn)` mới chặn merge.
- Tick **chỉ khi đã chạy kiểm**, ghi kết quả ngay trên dòng: `- [x] test liên quan của Studio xanh — kiểm: \`pnpm --filter @silence/studio exec vitest related --run src/renderer/x.ts\` → 14 pass`. Không tick theo suy đoán.
- Dòng `(CI)`: chỉ CI kiểm, vd toàn bộ test lõi, test Studio hay e2e (`AGENTS.md` → Test theo phạm vi). **Để trống, không quay lại tick**: PR chỉ merge được khi `ci-ok` xanh nên đã merge = đạt. Commit chỉ để tick làm CI chạy lại từ đầu.
- Không có dòng "PR đã merge": việc được đóng ngay trong PR (xem **Đóng việc**).

## Trong lúc làm

- Mỗi lần sửa file task: cập nhật `updated`; đổi pha thì đổi `phase`.
- Tick một bước Kế hoạch khi đã làm và kiểm theo cách ghi ở bước đó.
- **Không nới phạm vi.** Gặp việc ngoài tiêu chí → một dòng vào **Phát sinh**, làm tiếp việc chính.
- Ghi **Nhật ký** theo **Ghi nhật ký** ở các mốc: xong một bước, chốt một quyết định, một cách thử hỏng, trước khi dừng.

## Khi nào kết thúc

| Tín hiệu | Làm |
|---|---|
| Mọi tiêu chí (trừ `(user)`, `(CI)`) đã tick | **Đóng việc** ngay trong commit đầu, mở PR, squash merge khi CI xanh |
| Hơn ~7 tiêu chí, hoặc qua hơn 3 phiên chưa xong | Đề xuất tách thành nhiều việc, mỗi việc một PR |
| Phiên dài, ngữ cảnh đã nặng, hoặc user sắp đóng chat | Kết thúc **phiên**, không phải việc: **Ghi nhật ký**, commit dở dang lên nhánh nếu có, nhắc user mở chat mới và gõ `/todo resume T-xxx` |

## Ghi nhật ký

Thêm vào cuối **Nhật ký**, cập nhật `updated`. Chỉ ghi điều mà git (file đã sửa, commit) và Kế hoạch (bước đã tick) **không** cho biết. Chỉ những dòng có nội dung, ≤ ~6 dòng:

```
### YYYY-MM-DD HH:MM · bước 3 · Sonnet
- Dở: `metricsSummary` đã đọc song song; chưa có test file transcript hỏng
- Quyết định: giới hạn 8 luồng vì Windows báo EMFILE
- Đã thử, bỏ: `Promise.all` không giới hạn → EMFILE với ~500 file
- Phát hiện: `readTranscript` nuốt lỗi → test phải dùng file hỏng thật
- Bước kế: thêm case file lỗi vào `metrics.test.ts`, rồi tick bước 3
```

- Nhật ký dài quá ~40 dòng → gộp các mục cũ thành `### Tóm tắt tới nay`; dòng **Quyết định** và **Đã thử, bỏ** chuyển sang mục Thiết kế để giữ lâu dài.
- Thước đo: một phiên mới chỉ đọc file task phải làm tiếp được mà không hỏi lại.

## Thêm việc

1. Lấy mã bằng `node scripts/todo-claims.mjs reserve-id --session <id>` (chạy trong worktree của nhánh; giữ chỗ trong sổ chung nên hai phiên không trùng mã), rồi ghi bộ đếm `Mã tiếp theo` như script in ra. Không tự đọc bộ đếm trong README: thư mục có thể đang sau `main`.
2. Việc cần hơn ~5 dòng → tạo `todo/tasks/T-xxx-slug.md` từ mẫu, chỉ điền frontmatter + Mục tiêu + Phạm vi; slug ngắn, tiếng Anh không dấu. Việc nhỏ → chỉ một dòng.
3. Mặc định thêm vào **Later**. Thấy nên vào **Next** → một dòng gợi ý vị trí và lý do, không đặt câu hỏi; chỉ chuyển khi user nói. Ý tưởng chưa chắc → **Ideas**.
4. Ghi `blocked-by:` (trong dòng) và `depends:` (trong file) nếu phụ thuộc việc khác. Điền `model:` (mục **Model và effort**).
5. Mục lấy từ backlog theo mảng (`docs/security/backlog.md`, …) thì link ngược về mục đó.

## Đóng việc

User nói "xong" / "đóng" → trước tiên trình bày thẻ **Review đóng việc** (`cards.md` → 2): tiêu chí, còn dở, rủi ro nếu đóng, Phát sinh, kết luận nên/chưa nên đóng. Chỉ đóng khi user chọn. Luồng tự động sau cổng duyệt (mọi tiêu chí đã tick) không dừng hỏi; review gộp vào thẻ Báo xong.

Làm **trong commit đầu của việc, trước khi mở PR**, khi mọi tiêu chí (trừ `(user)`, `(CI)`) đã tick. An toàn vì việc chỉ thành "đã đóng" trên `main` khi PR merge, tức CI đã xanh:

1. Xoá dòng khỏi `todo/README.md`.
2. Đặt `status: done`, chuyển file vào `todo/tasks/archive/`. Không ghi số PR và kết quả CI vào `todo/`: chỉ biết sau khi mở PR, ghi thêm là CI chạy lại. Tiêu đề PR phải có `T-xxx` để tra lại được.
3. **Phát sinh** có mục → đề xuất thêm vào Later, chờ user chọn (không tự thêm; riêng mục `[kit]` thì ghi thẳng, xem **Nguyên tắc**). User đã chọn trước khi mở PR → thêm ngay trong PR này; chọn sau đó → theo luật thêm/xếp việc ở **Nguyên tắc**.
4. Commit, push, PR, merge theo skill `task-git` (merge chỉ qua `scripts/pr-merge.mjs`); rồi `node scripts/todo-claims.mjs release T-xxx`.
5. Tin cuối: thẻ **Báo xong** (`cards.md` → 4) — PR đã merge, việc user cần làm (kiểm `(user)`, pull thư mục chính khi hook/settings/skill đổi), việc vừa hết bị chặn, Phát sinh chờ chọn. **Bảng** chỉ khi user hỏi.

Việc không có PR (user nói xong) → bước 1–3 qua một PR `chore/todo-…` (tiêu đề có `T-xxx`), rồi release.

Việc con và việc cha đóng khác: [`reference.md`](reference.md) → **Việc cha / việc con** → Đóng.
