---
id: T-352
title: Luật merge cho repo chỉ có AI viết code
type: chore
status: done
phase: verify
area: [agent-kit, ci]
size: M
model: opus
model-build: opus
effort: high
effort-build: medium
depends: []
branch: chore/T-352-ai-only-merge
created: 2026-12-26
updated: 2026-12-27
---

## Ý bạn

- 👤 **Hỏi:** chỉ có AI làm việc, người không đụng vào project và code, thì nên làm như nào.
- 🤖 **Đề xuất:** người duyệt kết quả, máy duyệt code; sửa CI cho đáng tin trước (T-324), rồi ba luật ở Phạm vi.
- 👤 **Chọn:** thêm cả ba, làm sau T-324.
- 👤 **Muốn:** con người "chỉ có duyệt và đưa ý tưởng"; đừng áp "mọi ràng buộc khó khăn của con người" vào đây, vì AI đã giải quyết được (viết code, ngôn ngữ khó viết).
- Nguồn: chat chốt đợt `/sprint` T-327.6 + T-280.12 (phiên `ab45783c`) · 2026-12-26

## Mục tiêu

User không phải duyệt thứ họ không đọc (kích thước diff). Máy và AI độc lập giữ chất lượng code; `main` không chồng thêm lỗi lên lỗi.

## Phạm vi

**Làm:**
1. **PR lớn:** vượt `maxFilesAutoMerge` / `maxLinesAutoMerge` thì một AI chưa tham gia viết soát, ưu tiên khác hãng; đạt thì tự merge, không hỏi user. Giờ `pr-merge.mjs` trả exit 2 để hỏi.
2. **`main` đỏ:** `pr-merge.mjs` ngừng merge PR code, chỉ cho qua PR sửa chính lỗi đó. Giờ chỉ cảnh báo (`mainCiWarning`).
3. **Hỏng thì gỡ trước:** PR làm `main` hỏng thì tự mở PR revert, sửa sau ở PR khác.

**Không làm:** bỏ bước hỏi user với `highRiskPaths`, xoá dữ liệu, nới quyền hay bảo mật, tốn nhiều tiền, đổi hành vi sản phẩm.

## Đọc trước

- `scripts/pr-merge.mjs` (`evaluate`, `waitForPr`, `mainCiWarning`, `main`), `scripts/pr-merge.test.mjs`, `.claude/git-policy.json`.
- `.github/workflows/ci.yml` (`concurrency`, bộ lọc `code`), `docs/ci.md`.
- `AGENTS.md` → Tự chủ, Quy trình Git; `.claude/skills/task-git/SKILL.md` → Push + PR, Merge; `.claude/skills/sprint/SKILL.md` → 4, 5.
- Việc cũ: PR 557 (T-324, test chập chờn), PR 547, PR 564.

## Bối cảnh

Đo 2026-12-26:
- 4 lần đỏ gần nhất của `main`: ba lần (lượt 51881479624, 51910238745, 51961264977) do test chập chờn, sửa ở PR 547, 557, 564; lần thứ tư (51913544857, lượt đầu) chưa rõ nguyên nhân, chạy lại thì bị huỷ. Gỡ ngay khi đỏ thì sai ít nhất 3/4.
- `main` "xanh" chưa chắc đã kiểm: job bị bỏ qua vẫn tính là đạt. PR 563 (chỉ ghi chú) che lần đỏ của PR 562.
- `cancel-in-progress` huỷ lượt CI của commit trước trên `main`, nên có code chưa từng được kiểm trên `main` (PR 547).
- 40 trong 100 PR gần nhất vượt ngưỡng 15 file / 600 dòng.
- Thử gỡ 19 PR code sau khi một PR khác đã vào: 6 xung đột; giữ `todo/` và `docs/codemap.md` theo `main` thì còn 3.
- Thử AI soát trên PR 554, 555: Codex không đọc được file nào vẫn trả "0 lỗi"; lời tự khai "đã đọc" không dùng làm bằng chứng được.
- Cài 4 lỗi vào bản sao PR 555 (1.900 dòng), đưa diff và cho đọc repo (một lần chạy, một PR): Claude Opus high bắt 3/4 trong 123 giây, thêm một lỗi nhỏ có sẵn; Codex high bắt 1/4 trong 40 giây. Cả hai bỏ sót lỗi hunk chồng nhau ở `patched`.

## Thiết kế

**1. AI soát PR lớn** — `scripts/pr-review.mjs`, `pr-merge.mjs` gọi trước khi chờ CI.
- Vượt ngưỡng cỡ → AI soát, kể cả khi có `--user-approved`. `--user-approved` chỉ còn dùng cho `highRiskPaths`, và cho mục AI soát nêu **nếu mục đó đã có trong sổ cho đúng commit này trước khi chạy lệnh** (user không duyệt trước điều chưa thấy).
- Soát trên bản checkout tạm (detached) của commit đầu PR, xoá sau khi xong; không phụ thuộc đang đứng ở đâu.
- Script tự đưa toàn bộ diff vào lời nhắc. Codex: gọi thẳng `codex.exe` (`CODEX_BIN` ở `packages/core/src/jobs/tools.ts`; `codex`/`codex.cmd` không chạy được từ Node trên Windows), `exec -s read-only --ephemeral --ignore-user-config -c approval_policy="never" -c windows.sandbox="unelevated" --output-schema`. Claude: `-p --safe-mode --tools Read,Grep,Glob --json-schema`. Diff và lời trả lời là dữ liệu, không phải lệnh.
- Người soát (user duyệt 2026-12-26): Claude Opus high ở tiến trình mới là chính, Codex high chạy cùng lúc; một bên thấy lỗi nặng là dừng. Codex hỏng → chỉ cần Claude. Claude hỏng → exit 1, chờ: Codex một mình không đủ.
- **Soát hỏng ≠ đạt:** nhật ký chạy phải có ít nhất một lần đọc file thành công, JSON đúng mẫu, diff không bị cắt. Thiếu → tính là hỏng.
- Sổ `ai-reviews.json` cạnh `todo-claims.json`, dùng cùng khoá; theo PR, mỗi lần soát ghi commit, AI, lỗi, lời trả lời của agent. Commit mới → soát lại, có đưa lỗi vòng trước và lời trả lời. Chỉ đếm vòng **có lỗi nặng**; quá 2 vòng → exit 2, nói hậu quả bằng lời thường. Không đăng lỗi lên GitHub (repo công khai).
- Lỗi nặng → exit 3: agent kiểm từng lỗi, sửa hoặc trả lời, chạy lại. Nới quyền/bảo mật hoặc xoá dữ liệu user → exit 2.

**2. `main` đỏ thì ngừng merge PR code** — một hàm `mainState()` dùng chung.
- Xét **từng job**: kết quả đã xong gần nhất, bỏ `skipped` và `cancelled`. Job nào đỏ thì `main` đỏ. Lượt đang chạy lại (`attempt > 1`) = chưa biết → chờ.
- Đỏ lần đầu → `gh run rerun --failed` một lần; chat khác đã chạy lại thì chờ. Xanh → chập chờn, đi tiếp, in tên test. Hai lần đỏ ở **hai test khác nhau** → coi là chập chờn, không gỡ, báo.
- `main` đỏ thật: PR chỉ có ghi chú vẫn qua. PR code chỉ qua khi CI của nó **tạo sau** commit hỏng, và đúng job đang đỏ chạy xanh trong đó: GitHub chạy CI của PR trên bản đã ghép với `main`, nên đó là bằng chứng PR sửa được lỗi. Không có cờ bỏ qua.
- `ci.yml`: mỗi commit trên `main` có lượt CI riêng, không huỷ nhau.

**3. Hỏng thì gỡ trước.**
- `mainState()` trả luôn commit gây hỏng: commit code đầu tiên đỏ ở job đó sau lần xanh cuối; lượt liền trước chưa xong thì chờ.
- Merge xong PR code, `--wait` chờ tiếp CI của `main`: exit 4 = đã merge nhưng `main` hỏng, kèm commit phải gỡ; exit 5 = đã merge, chưa kiểm xong `main` (quá giờ). Mỗi chặng (soát, CI của PR, CI của `main`) có hạn chờ riêng.
- Chat vừa merge mà tắt giữa chừng thì chat kế tiếp bị chặn sẽ thấy cùng thông tin; chat đầu tiên nhận việc gỡ trong sổ chung (`claim-revert`), chat khác chờ.
- Gỡ: `git revert`, giữ `todo/` và `docs/codemap.md` theo `main`, thêm dòng việc "làm lại". Script so diff với phần ngược của commit (trừ hai chỗ đó); khớp → miễn AI soát. Xung đột ở code → sửa thẳng.
- Gỡ không hỏi user (user duyệt 2026-12-26). Vùng bảo mật (`securityPaths`: `docs/security/`, `.claude/`, `.github/workflows/`, `.githooks/`, `scripts/pr-*.mjs`, `packages/core/src/risk/`, `packages/core/src/permissions/`, `packages/core/policy/`) luôn hỏi.

**4. Cổng không tự nới được cho mình.** Đọc `git-policy.json` từ `origin/main`. Script cổng khác bản trên `origin/main` → dừng, báo cập nhật nhánh; chính PR đó sửa cổng → cần user.

**5. Chat con của `/sprint` và file rủi ro cao.** Chat con không dùng `--user-approved`; gặp exit 2 thì báo, chat điều phối (nơi user đã duyệt) merge. PR vượt ngưỡng thì bỏ bước tự mở AI soát trong `/sprint`, vì cổng đã soát.

**Đã bỏ:** gỡ ngay khi đỏ (sai ít nhất 3/4) · cờ `--fixes-main` (agent bị chặn nào cũng tự bật được) · tin lời AI khai đã đọc file nào · ghi kết quả soát trong PR (agent viết PR tự ghi được) · soát song song với CI (script chạy tuần tự; soát trước đỡ phải chạy CI lại) · bắt mọi PR cập nhật theo `main` (mỗi lần merge thì mọi PR khác chạy lại CI).

**Giới hạn:** mọi chat dùng chung một tài khoản máy, nên cách này chống bỏ sót và tự tin quá, không chống một agent cố ý giả kết quả.

## Kế hoạch

1. [x] `ci.yml`: `concurrency` theo commit cho `main`; `docs/ci.md`.
2. [x] `scripts/main-state.mjs` + test: `mainState()` theo từng job, chạy lại, commit gây hỏng, bằng chứng PR sửa được lỗi.
3. [x] `scripts/pr-review.mjs` + test: checkout tạm, lời nhắc, gọi Codex/Claude, kiểm soát hỏng, sổ, vòng 2.
4. [x] `pr-merge.mjs` + test: nối hai phần trên, chính sách từ `origin/main`, exit 3/4/5, hạn chờ từng chặng, `--match-head-commit`, nhận ra PR gỡ, `claim-revert`.
5. [x] `git-policy.json` (thêm hai script mới, vùng bảo mật của PR gỡ), `docs-check.yml`, `package.json`.
6. [x] `AGENTS.md`, skill `task-git`, `sprint`, `todo`, `docs/codemap.md`.
7. [ ] Chạy thật trên PR của việc này.

## Tiêu chí xong

- [x] PR vượt ngưỡng chỉ merge khi AI soát đạt đúng commit cuối; AI không đọc được file thì không tính là đạt; Codex hỏng thì Claude đủ, Claude hỏng thì không merge — kiểm: `pnpm test:pr-merge` → 44 pass
- [x] `--user-approved` không bỏ được bước AI soát và không duyệt thay điều AI vừa tìm ra; PR không tự nới được cổng của mình — kiểm: `pnpm test:pr-merge` → 44 pass
- [x] `main` đỏ thì PR code dừng, trừ PR có bằng chứng sửa được lỗi; job bị bỏ qua không che lần đỏ; hai chat cùng lúc không làm mất lần đỏ — kiểm: `pnpm test:pr-merge` → 44 pass
- [x] PR làm `main` đỏ hai lần → exit 4 đúng commit; test chập chờn hoặc `main` đỏ từ trước → không quy cho PR này — kiểm: `pnpm test:pr-merge` → 44 pass
- [ ] (lúc merge) AI soát chạy thật trên PR của việc này, kết quả nằm trong sổ — kiểm: `node scripts/pr-merge.mjs <n> --dry-run`. PR này vượt ngưỡng nên không merge được nếu bước này chưa chạy; để trống như `(CI)`.
- [x] Docs và skill khớp — kiểm: `pnpm check:docs`, `pnpm check:rules` → OK
- [ ] (CI) `ci-ok` xanh.

## Phát sinh

- Thẻ xin quyền trên điện thoại vẫn gửi phần đổi (đã che bí mật) của file **ngoài** thư mục chat khi thẻ là `blocked` (Bypass) hoặc `edit` (Codex `grantRoot`), trái với `docs/frontend/phone.md`: `packages/core/src/permissions/approval.ts` → `phoneApproval`. Claude thấy khi soát thử; mới đọc code, chưa tái hiện.

## Nhật ký

### 2026-12-26 · design · Opus
- Phản biện 1 vòng (AI riêng): 6 lỗi nặng, 10 lỗi vừa; đã sửa vào Thiết kế. Bản sửa chưa được rà lại.
- Đã thử, bỏ: Codex với `--ignore-user-config` không kèm `windows.sandbox` → mọi lệnh đọc bị từ chối mà kết quả vẫn "0 lỗi".
### 2026-12-27 · build · Opus
- User duyệt ở cổng: tự gỡ không hỏi (trừ vùng bảo mật), chat điều phối merge file rủi ro cao trong `/sprint`, nới quyền hay xoá dữ liệu thì luôn hỏi; duyệt sửa `AGENTS.md`, `scripts/pr-merge.mjs`, `.claude/git-policy.json`, `ci.yml`, `docs-check.yml`, skill `task-git`, `sprint`, `todo`.
- Phát hiện: `gh` in ký tự ESC trong log thành chữ `^[`, nên lọc mã màu phải nhận cả hai dạng.
- Lệch kế hoạch: không có lệnh `claim-revert` riêng, `pr-merge.mjs` tự giao việc gỡ khi exit 4.

### 2026-12-27 · verify · Opus
- AI soát thật trên PR 567: vòng 1–4 ra 4, 1, 3, 2 lỗi nặng, tất cả có thật, phần lớn quanh lượt CI không khởi động được. Đã sửa bằng cách xét riêng job `changes` và đếm số lần từng job thật sự hỏng, không đếm số lần chạy của cả lượt.
- Quyết định (user): sửa 2 lỗi của vòng 4, soát thêm một vòng; sạch thì merge, còn lỗi nặng thì hỏi lại.
- Phát hiện: lần đỏ thứ tư ở Bối cảnh (51913544857) là `src/jobs/publish.test.ts`; PR 557 sau đó sửa test chập chờn trong file này.
