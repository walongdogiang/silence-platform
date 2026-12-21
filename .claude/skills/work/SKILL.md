---
name: work
description: Làm trọn một việc trong todo/ từ kế hoạch tới merge, chỉ hỏi user một lần ở cổng duyệt.
argument-hint: "T-xxx"
disable-model-invocation: true
---

# /work — làm trọn một việc

Chỉ điều phối. Luật nằm ở skill `todo` (vòng đời, cổng duyệt, model) và `task-git` (worktree, commit, PR, merge); không chép lại ở đây.

Việc: $ARGUMENTS (dạng `T-xxx` hoặc `task T-xxx`; trống → chọn việc theo `/todo`, hỏi user nếu có nhiều hướng).

0. **Vào plan mode trước mọi bước khác:** chưa ở plan mode thì gọi `EnterPlanMode` ngay (với `opusplan`, model chuyển sang Opus từ bước kế). Không có công cụ đó (vd `claude -p`) thì làm tiếp, cổng duyệt hỏi trong chat.
1. **Nhận việc** theo `todo` (claim). Đọc file việc và đúng phần code cần thiết.
2. **Tự rà kế hoạch** theo `/phan-bien` tới khi một vòng không ra lỗi mới; tối đa 3 vòng, điều còn mở nêu ở cổng duyệt. Có cần subagent độc lập hay không do `/phan-bien` quyết.
3. **Cổng duyệt** (nội dung theo `todo`: phương án, Cách giải quyết, Kế hoạch, Tiêu chí xong, `model-build` · `effort-build`):
   - Đang ở plan mode: kế hoạch trình ra (ExitPlanMode) **chính là** cổng duyệt; không hỏi thêm trong chat, không ghi file trước khi duyệt. Dòng cuối kế hoạch: "Duyệt bằng **Yes, and use auto mode**".
   - Không ở plan mode: hỏi cổng duyệt trong chat theo `todo`.
   - `model-build: opus` → dòng đầu kế hoạch ghi: "Cần Opus viết code: bấm Esc, gõ `/model opus`, rồi duyệt" (opusplan chuyển sang Sonnet ngay khi duyệt).
4. **Sau khi duyệt:** ghi Kế hoạch + Tiêu chí vào file việc, claim `--areas`, tạo worktree, code, kiểm theo phạm vi (`AGENTS.md` → Test theo phạm vi), rồi làm tới merge theo `task-git`.
5. **Auto-fix:** có công cụ PR của app desktop (`mcp__ccd_pr__*`) thì bật theo `task-git`; CLI không có thì bỏ qua, agent tự sửa CI theo `task-git` → CI đỏ.
