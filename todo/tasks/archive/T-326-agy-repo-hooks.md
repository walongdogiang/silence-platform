---
id: T-326
title: Chat agy không tự chạy hook, plugin và MCP của repo
type: fix
status: done
phase: verify
area: [core, docs]
size: M
model: opus
effort: high
depends: []
branch: fix/T-326-agy-repo-hooks
created: 2026-12-25
updated: 2026-12-25
---

## Ý bạn

- 🤖 **Cảnh báo:** thấy khi làm T-280.5 (việc vắng mặt cho agy): agy chạy hook và MCP của repo mà không hỏi, kể cả khi `strict`.
- 🤖 **Đề xuất:** a) agent riêng của 5ilence, b) cổng duyệt cấu hình repo như Claude, c) cả hai. Chờ user chọn.
- 👤 **Muốn:** dùng agy trong 5ilence "phải sử dụng chất lượng và sức mạnh như ở app antigravity, chỉ thêm những config và harness của app và user" (2026-12-25).
- 👤 **Chọn:** "Duyệt c" (2026-12-25).
- Nguồn: phiên con của chat T-280.5 (`local_d482d435-86d9-474c-8c22-a8731f01e1ca`) · 2026-12-25

## Mục tiêu

Mở chat agy trên một repo lạ không làm chương trình nào của repo chạy khi user chưa đồng ý; agy không gõ được vào lệnh đang chạy mà không hỏi; lượt agy hỏng (hết hạn mức, 401, 400) hiện là lỗi, không phải câu trả lời.

## Phạm vi

**Làm:** adapter agy của chat thường (và phiên con `delegate`), spec quyền và spec adapter.
**Không làm:** việc vắng mặt (`jobs/agy.ts`), đã chặn từ T-280.5.

## Đọc trước

- `packages/core/src/jobs/agy.ts` → `agentFile`, `HOOKS`, `ownAgent`, `verify`; `backends/agy/index.ts` → `spawnAgy`, `checkStrict`, `coreServers`, `onPromptDone`; `backends/agy/failure.ts`.
- `docs/adapters/agy-acp.md` → Việc vắng mặt; `docs/security/permissions.md` → Cấu hình repo và MCP.

## Tái hiện

Đo trên agy 1.6.0 thật (2026-12-25) qua `AgyBackend` như chat thường, repo và thư mục agy tạm, mỗi thứ gài chỉ ghi một dòng vào file đánh dấu:

- **Hook:** `SessionStart`, `PreInvocation`, `PreToolUse` của `.agents/hooks.json` và `.agents/plugins/*/hooks.json` chạy bằng tài khoản thật của user, không có `session/request_permission`.
- **MCP:** máy chủ của `.agents/mcp_config.json` và của plugin được khởi động, không hỏi.
- **Lúc nào:** từ tin nhắn đầu tiên. Mở phiên mà chưa gửi gì, hoặc chỉ đọc lại lịch sử (`history()`), thì không thứ nào chạy.
- **`manage_task`:** `send_input` gõ `otter` vào `Read-Host` đang chờ, không hỏi; lệnh nhận chữ và ghi file. Phần canh `strict` không báo.
- **Agent riêng** (`inheritCustomizations: false`), cùng repo gài:

| `inheritMcp` | Agent được cho biết tên máy chủ của lõi | Công cụ của lõi | Thứ của repo chạy |
| --- | --- | --- | --- |
| false | không | không dùng được | không |
| **false** | **có** | **chạy** | **không** |
| true | có | chạy | MCP của repo |

`inheritCustomizations: true` thì hook và MCP của repo chạy cả.

## Thiết kế

**Đã chốt (user duyệt 2026-12-25): c) agy nguyên bản, chỉ hạn chế khi repo gài thứ tự chạy mà user chưa duyệt.**

- **Repo sạch, hoặc đã duyệt:** agent mặc định của agy, đủ công cụ, skill, AI con. Không có `--agent`.
- **Repo có thứ tự chạy, chưa duyệt:** thẻ duyệt sẵn có (`REPO_CONFIG_REVIEW`). Chọn "chạy không nạp", hoặc không người trông: agent hạn chế (mục a+).
- **`manage_task`:** lõi ghi hook vào `<thư mục agy>/config/hooks.json` của mình. Đo thật với agent mặc định (2/2): gõ chữ thành `request_permission`. Hook hỏng thì agy cho qua, nên vẫn cần lưới lúc chạy.
- **Quét ở đâu:** từ thư mục chat lên gốc repo. Đo thật: chat ở `sub/deep` vẫn chạy `.agents` ở gốc; `scanRepoConfig` hiện chỉ đọc thư mục chat.
- **Quét gì:** trong `.agents`, chỉ skill và file chữ là không hỏi; mọi thứ khác, kể cả file lạ, vào danh sách duyệt, để bản agy mới thêm loại file thì vẫn hỏi.
- **Lúc nào:** `.agents` xuất hiện giữa lượt thì tiến trình đang chạy không nạp (đo 1 lần); lần mở sau thì nạp, nên quét trước mỗi lần mở và mỗi lượt như với Claude.
- **Chat cũ:** repo sạch hoặc đã duyệt thì giữ hội thoại; chỉ khi "chạy không nạp" mới phải mở hội thoại mới.

Các phương án đã cân nhắc:

- **a+) Agent riêng giữ sức của agy (dùng làm chế độ hạn chế của c):** như a nhưng `excludeDefaultComponents: false`. Đo thật (4 lượt chạy với agent riêng): không hook, MCP nào của repo chạy; **skill của repo vẫn thấy**; công cụ của lõi chạy; `manage_task` gõ chữ thành `request_permission` nhờ hook của agent.
  - Có `tools:` thì agent chỉ có đúng danh sách đó (cộng `manage_task`, MCP); bỏ `tools:` thì mất sửa file và chạy lệnh. Agent mặc định có thêm: `search_web`, `schedule`, `swarm`, `run_workflow`, `ask_question`, `update_steps`, `send_message`, `define_subagent`, `invoke_subagent`, `manage_subagents` (lượt khác thấy cả `generate_image`).
  - Chưa đo: ghi các tên đó vào `tools:` có được nhận không; AI con (`invoke_subagent`, `swarm`) có thừa hưởng đồ của repo, có xin quyền không. Công cụ nào không đạt thì để ngoài và báo user.
  - Từ chối gõ chữ thì lệnh vẫn chờ nhập và lượt không kết thúc (2/2 lần, quá 45 giây): adapter phải tắt lệnh hoặc kết thúc lượt.
- **a) Agent riêng, bốn công cụ:** `--agent` với agent của lõi, `inheritCustomizations: false`, `inheritMcp: false`, tên máy chủ của lõi ghi trong lời dặn, hook `PreToolUse` cho `manage_task`. Mất: skill và plugin trong `.agents` của repo, kể cả repo của chính user. `AGENTS.md` do lõi tự đưa vào như Codex (`agentsMd`).
- **b) Cổng duyệt:** `scanRepoConfig` đọc thêm `.agents`. Giữ skill, plugin. Phải đọc đúng mọi dạng file của agy và theo từng phiên bản; không sửa được `manage_task`.
- **c) Cả hai:** agent riêng tới khi user duyệt `.agents` của repo, sau đó agent mặc định. Nhiều code nhất; khi đã duyệt thì `manage_task` hở như b.
- **Chat agy cũ (a, c):** đo thật (2/2 lần): hội thoại bắt đầu bằng agent mặc định, mở lại bằng `session/load` kèm `--agent` của lõi, thì `PreInvocation` và MCP của repo vẫn chạy. Truyền `--agent` không đủ; phải mở hội thoại mới.
- **Ràng buộc của a** (từ T-280.5): `manage_task` chỉ hỏi nhờ hook trong `hooks.json` của agent, mà hook hỏng thì agy cho qua, nên cần thêm lưới lúc chạy; agy đọc lại `agent.md` giữa phiên, ở chat thường chỉ có luật `POLICY_TAMPER` che thư mục đó; tên agent không tìm thấy thì agy lặng lẽ dùng agent mặc định.
- **Đã thử, bỏ: chế độ hạn chế của chính agy.** App Antigravity chặn hook và MCP của repo chưa tin ([workspace-trust](https://antigravity.google/docs/workspace-trust/)), nhưng `agy acp` chạy hook của repo theo thiết kế ([acp](https://antigravity.google/docs/ide/extensions/acp/)). Đặt `workspace_trust.pbtxt` rỗng hoặc hỏng ở ba chỗ trong thư mục agy: hook và MCP vẫn chạy; tài liệu không có cờ nào ép chế độ này.
- **Hãng khác:** Codex bỏ `.codex/` của repo chưa tin và duyệt hook theo hash ([hooks](https://learn.chatgpt.com/docs/hooks.md)); Cursor tắt workspace trust mặc định, MCP phải duyệt ([security](https://cursor.com/docs/agent/security)).
- **Nhu cầu thật:** không project nào trong `D:\vuhieu` (sâu 3 cấp) có `.agents` (2026-12-25), nên a chưa làm mất gì.
- Lỗi hiện như câu trả lời: dùng `splitFailure` cho cả chat thường, dù chọn phương án nào.

## Câu hỏi mở

- [x] User duyệt c.

## Kế hoạch

1. [x] Test đỏ trước: 10 test mới trong `agy.test.ts` đỏ với adapter cũ, xanh với bản mới.
2. [x] Quét các thư mục agy đọc tới gốc repo · `repoConfig/agy.ts`; cổng theo từng AI · `sessions/manager.ts`.
3. [x] Agent hạn chế khi không nạp cấu hình · `backends/agy/limited.ts`; hội thoại khác kiểu thì mở mới (`CannotResume`).
4. [x] `manage_task` phải hỏi, từ chối thì đóng agy rồi mở lại hội thoại ở tin kế.
5. [x] Lệnh thử agent hạn chế mỗi phiên bản agy trong thư mục gài sẵn (`checkStrict(version, true)`).
6. [x] Lượt hỏng hiện là lỗi. Thẻ duyệt ở Studio có "chạy không nạp" khi agy nhận lượt. Cập nhật spec.

## Tiêu chí xong

- [x] Repo gài hook, plugin, MCP chưa duyệt (kể cả chat ở thư mục con): cần duyệt, chưa gì chạy — kiểm: `vitest run src/repoConfig/review.test.ts` → 21 pass
- [x] "Chạy không nạp": thứ gài không chạy; công cụ của lõi, tìm web, skill của repo vẫn dùng được (agy 1.6.0 thật) — kiểm: `SILENCE_LIVE_AGY=1 … agy.live.test.ts -t T-326` → 3 pass
- [x] Đã duyệt hoặc repo sạch: agent mặc định của agy, không có `--agent` — kiểm: `agy.test.ts` → 59 pass, và lệnh live trên
- [x] `manage_task` gõ chữ phải hỏi, từ chối thì lượt không treo và hội thoại đi tiếp — kiểm: `agy.test.ts` và lệnh live trên
- [x] Lượt hỏng hiện lỗi đúng loại, chữ đã viết trước lỗi vẫn giữ: đỏ trước, xanh sau — kiểm: `agy.test.ts`
- [x] Spec khớp — kiểm: `pnpm check:docs` → OK
- [ ] (CI) test lõi xanh
- [ ] (user) Mở chat agy trên một repo có `.agents/hooks.json`, xem thẻ duyệt hiện đúng

## Phát sinh

- Bảo mật: hash duyệt cấu hình **Claude** chỉ tính 300 ký tự đầu của mỗi lệnh (`repoConfig/review.ts::cut`), nên đổi phần sau của một lệnh dài không bị hỏi lại. File của agy đã tính cả file.
- agy: dừng một lượt khi lệnh còn chạy nền thì tin sau có thể chờ tới khi lệnh đó xong; xét đóng agy rồi mở lại như với `manage_task`.
- agy: kết quả `manage_task` (xem log lệnh của chính nó) taint chat vì `kind: "other"`; xét bỏ.
- agy: chưa đo AI con mở giữa lượt có nạp `.agents/hooks.json` mà AI vừa tự ghi không (`docs/security/permissions.md` → Còn hở).
- Đối chiếu từng AI với app gốc: đang làm ở phiên `local_d5775dac-7bbc-4722-b33e-147392e438ff`.

## Nhật ký

### 2026-12-25 12:50 · design · Opus
- Phát hiện: lần đo đầu MCP không để lại dấu vì cách trích dẫn lệnh `cmd.exe` của phép thử, không phải vì agy không khởi động; đổi sang `node -e` thì có.
- Bước kế: chờ user chọn ở cổng duyệt.

### 2026-12-25 16:40 · build, verify · Opus
- Phát hiện: Studio luôn tạo chat bằng Claude rồi đổi sang agy ở `session.prompt`, nên cổng phải ở lúc agy nhận lượt và phải có "chạy không nạp" ở đó.
- Phát hiện: file xuất hiện giữa hai tin của cùng tiến trình thì tin sau nạp luôn, mà lõi có lúc tự gửi tin → `repoConfigOk` trước mỗi `session/prompt`.
- Đã thử, bỏ: từ chối gõ chữ rồi chỉ `session/cancel` → tin sau vẫn treo vì lệnh cũ còn chờ nhập.
- Quyết định: duyệt cho agy tách khỏi duyệt cho Claude, để từ chối hook của Claude không làm agy yếu đi.
