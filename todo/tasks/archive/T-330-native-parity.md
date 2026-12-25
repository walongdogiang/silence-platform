---
id: T-330
title: So Claude, Codex và agy trong 5ilence với app gốc của từng AI
type: research
status: done
phase: design
area: [core, docs]
size: M
model: opus
depends: []
created: 2026-12-25
updated: 2026-12-25
---

## Ý bạn

- 👤 **Muốn:** dùng một AI trong 5ilence phải được chất lượng và sức mạnh như app gốc của nó, 5ilence chỉ thêm cấu hình và harness (2026-12-25).
- 🤖 **Đề xuất:** sáu việc, xếp theo mức ảnh hưởng.
- 👤 **Chọn:** "Bốn việc đầu" → T-331, T-332, T-333, T-334.
- Nguồn: phiên con của chat T-326 (`local_55995ece-e77c-43d7-85ba-eae41927c91f`) · 2026-12-25

## Thiết kế

Bản đo: Claude Code đi kèm SDK 2.1.327 so với CLI của user 2.1.354 · Codex 0.178.0 · agy 1.6.0 · Windows 10 · code ở `6410a7a9`.
Cách biết: **đo** = chạy CLI thật (repo và thư mục dữ liệu tạm; API giả khi được) · **code** = đọc code · **spec** = tài liệu adapter đã đo trước đây.
Không sửa code. Script đo là đồ tạm, không nằm trong repo; cách đo ghi ở từng dòng.

### Claude

| Mục | Kết quả | Bằng chứng |
| --- | --- | --- |
| Lời dẫn gốc, công cụ | Giữ (preset `claude_code`) | đo: `init.tools` như CLI trừ nhóm tắt cố ý; code `claude/index.ts` `options()` |
| Skill, lệnh `/`, AI con | Giữ | đo: `supportedCommands` gần trùng (lệch vài tên do khác phiên bản), 6 AI con giống hệt |
| Cấu hình, hook, plugin, MCP của user | Giữ (`settingSources` user/project/local) | code, spec; user chưa có MCP nào nên chưa đo MCP |
| Ảnh, tìm web, plan, câu hỏi dạng thẻ, đồng hồ context | Giữ | code, spec |
| Mức effort | Giữ (low→max) | đo |
| **Model** | **Mất bản mới:** `opus` = Opus 5.5, `sonnet` = Sonnet 5.5; CLI của user: Opus 5.6, Sonnet 5.6 | đo: `supportedModels()` cùng tài khoản, đổi mỗi binary |
| Cron*, RemoteTrigger, PushNotification, SendToProject*, DesignSync, Artifact*, Enter/ExitWorktree, connector `mcp__claude_ai_*` | Mất cố ý | code `toolMap.ts` `DISALLOWED`, ADR 0004 |

Nguyên nhân model cũ: `packages/core/package.json` khoá SDK `0.3.327`; bản mới trên npm `0.3.358` (kèm 2.1.358). SDK cũ + `pathToClaudeCodeExecutable` = CLI của user: các lệnh hỏi danh sách chạy được (chưa thử cả lượt).
Chưa kiểm: truyền tên đầy đủ `claude-opus-5-6` cho binary cũ có được không.

### Codex

| Mục | Kết quả | Bằng chứng |
| --- | --- | --- |
| Lời dẫn gốc | Giữ, giống từng chữ (18.160 ký tự); chỉ phần mô tả quyền ngắn hơn | đo: so request gửi model |
| Công cụ | Giữ, cùng danh sách + `submit_plan`; mất chế độ `tty` | đo |
| Skill của user và của repo, `AGENTS.md` cả hai cấp | Giữ | đo |
| AI con (`collaboration.*`) | Giữ ở phía model; dòng AI con không hiện trong chat | đo (có công cụ) + code (`itemStart` bỏ `collabAgentToolCall`) |
| Lệnh cần mạng | Giữ: Codex xin chạy ngoài sandbox, lõi xét | đo: `npm view` chạy được ở cả hai kiểu duyệt |
| Model | Giữ; tài khoản này có gpt-6-luna, gpt-5.6-luna, low→max | đo |
| Effort `ultra`, `persistent` | Mất (bảng `EFFORTS` bỏ tên lạ); tài khoản này không có model nào dùng tới | đo + code |
| **Ảnh** | **Mất, không báo:** Studio cho gửi, chat hiện ảnh, model không nhận | đo qua `CodexBackend`: request không có `input_image`; gửi thẳng `{type:"image",url:"data:…"}` thì có. `Composer.tsx:281`, `codex/index.ts` `send` |
| **Mở skill** | **Mất một phần:** đọc file skill bị chấm `ask` (`FS_OUTSIDE_WS`), không có "Luôn cho phép" | đo ở `classify()`; chưa xem thẻ trong app |
| Câu hỏi có lựa chọn | Mất một phần: hiện thành chữ, không có nút | đo: `request_user_input_async` → tin nhắn thường; app-server có sẵn field `questions` |
| Đồng hồ context | Mất | code: không có `contextUsage` |
| **Tìm web** | Mất cố ý (T-204, agent tự chọn): chạy phía OpenAI, không hỏi được trước | code, spec. 0.178 có 4 mức: disabled, cached, indexed, live |
| Gõ vào lệnh đang chạy, `.codex/` của repo | Mất cố ý (T-321) | spec |

Chưa kiểm: tạo ảnh (`imageGeneration`) hiện ra sao; plugin của user (work-pets, plugin-management, visualize) trong một lượt thật; `goals`, `review/start`.

### agy

| Mục | Kết quả | Bằng chứng |
| --- | --- | --- |
| Agent mặc định, đủ công cụ, AI con, skill có sẵn, tìm web | Giữ | T-326 đo; đo: danh sách lệnh |
| Model và mức suy nghĩ | Giữ (2 model, low→xhigh) | đo |
| **Ảnh** | **Mất, không báo** (như Codex) | đo: agy nói đúng màu ảnh khi gửi qua ACP; code `agy/index.ts` `send` chỉ gửi chữ |
| **Mở skill** | **Mất một phần:** agy đọc `SKILL.md` bằng `read_file`, lõi chấm `ask` mỗi lần, kể cả skill có sẵn | đo (agy hỏi) + đo `classify()` |
| Câu hỏi có lựa chọn | Mất một phần: thành chữ `[1] Tea [2] Coffee` rồi hết lượt | đo. Khai `clientCapabilities.elicitation.form` → agy gửi `elicitation/create` có lựa chọn |
| Skill, plugin, MCP user cài ở `~/.gemini` | Mất; **hiện user chưa cài gì** (chỉ plugin `swarm` có sẵn, `mcp_config.json` rỗng) | đo + liệt kê tên |
| Lệnh `/` ở tin đầu | Mất: lõi chèn `DELEGATE_HINT` lên trước nên agy coi là chữ. Tin sau chạy bình thường | đo: `/usage` đứng đầu chạy, đứng sau lời dẫn thì không |
| Đồng hồ context, hạn mức | Mất: agy gửi `usage_update {used,size}`, `/usage` cho % còn lại; adapter bỏ qua | đo + code |
| Tự đọc, sửa không hỏi; mode plan của agy | Mất cố ý (`strict`) | spec |
| Hook, plugin, MCP của repo | Việc T-326 | — |

Hai cách cho agy thấy đồ user cài (đo với thư mục giả):
- **Nối thư mục:** junction `config/skills` và `config/plugins` từ `~/.gemini` vào thư mục agy của lõi: agy thấy cả hai. MCP phải chép riêng (chưa đo).
- **Dùng chung gốc:** `--gemini-dir ~/.gemini --app-data-dir <tên riêng>`: thấy đồ của user, `settings.json` riêng vẫn giữ `strict` (đo: agy hỏi trước khi đọc). Nhưng T-326 định ghi `config/hooks.json`, khi đó sẽ ghi vào cấu hình thật của user. `--app-data-dir` chỉ nhận tên, đường dẫn tuyệt đối thì lỗi.

`_meta.antigravity.systemPrompt.append` ở `session/new` có tác dụng (đo): dùng thay `DELEGATE_HINT` ở tin đầu. Chưa đo với `session/load`.

### Xếp hạng (theo số lần user gặp × mức hại)

1. Claude chạy model đời trước — mọi chat Claude, không có dấu hiệu nào.
2. Ảnh gửi Codex/agy bị bỏ mà không báo — AI trả lời như chưa thấy ảnh.
3. Mở skill thì hỏi mỗi lần (Codex, agy) — vắng mặt hoặc qua `delegate` thì không ai trả lời.
4. Codex không tìm web.
5. Câu hỏi của Codex/agy không có nút.
6. Nhóm agy: đồ user cài, lệnh `/` tin đầu, đồng hồ context (cả Codex), hạn mức.

### Đề xuất

- **1 · SDK.** a) nâng SDK lên bản mới, chạy lại test live của adapter, thêm nhắc khi SDK cũ hơn CLI của máy **(khuyến nghị)**; b) chạy bằng `claude.exe` của user: luôn mới, nhưng CLI tự cập nhật thì hook chặn lệnh chưa được kiểm; c) giữ. `pnpm-lock.yaml` thuộc `highRiskPaths`.
- **2 · Ảnh.** a) gửi ảnh thật cho cả hai **(khuyến nghị)**; b) chỉ chặn và báo như model không đọc ảnh.
- **3 · Skill.** a) đọc trong thư mục skill của chính AI đó thì không hỏi, chỉ đọc, vẫn chặn tên bí mật **(khuyến nghị)**; b) cho "Luôn cho phép" theo thư mục; c) giữ. Đụng luật quyền.
- **4 · Tìm web Codex.** a) bật, hiện từng lần tìm, đánh dấu chat đã đọc nội dung ngoài, như agy đang chạy **(khuyến nghị)**; b) bật nhưng chỉ mức `cached`; c) giữ tắt. Rủi ro: câu tìm kiếm có thể mang dữ liệu ra ngoài mà không hỏi trước.
- **5 · Câu hỏi.** Nối cả hai vào thẻ hỏi sẵn có của Claude.
- **6 · agy.** Sau T-326: nối thư mục skill, plugin; `systemPrompt.append`; đọc `usage_update`.

## Phát sinh

User chưa chọn đưa vào `todo/`: câu hỏi của Codex và agy thành thẻ có nút (đề xuất 5); nhóm agy: đồ user cài, lệnh `/` ở tin đầu, đồng hồ context, hạn mức (đề xuất 6).
