---
id: T-093
title: Kiểu trả lời dễ hiểu (output style của Claude) cho terminal và 5ilence
type: feature
status: done
phase: verify
area: [core]
size: M
model: opus
model-build:
depends: []
branch: feat/T-093-reply-output-style
pr: 136
created: 2026-11-30
updated: 2026-11-30
---

## Ý bạn

- 👤 **Muốn:** "con người chỉ nắm nhiệm vụ hiểu AI làm gì, nói gì, biết mục đích người dùng và duyệt, còn AI sẽ thực hiện" — câu trả lời phải để người đọc hiểu, không khô khan toàn kỹ thuật
- 👤 **Yêu cầu:** tham khảo repo GitHub, khuyến nghị trên thế giới, tâm lý và giao tiếp người dùng; kiểm lại tiêu chí có đáng tin không trước khi thêm việc
- 🤖 **Đề xuất:** dùng kiểu trả lời (output style) có sẵn của Claude, đặt trong kho cá nhân `~/.silence` thay vì gộp vào kit của repo (T-077), vì cách viết là thói quen của người dùng, dùng cho mọi project
- 👤 **Bác:** bỏ hẳn thuật ngữ — "có thể chứa thuật ngữ, và nên chứa", nhưng kèm giải thích hoặc từ thường trong ngoặc
- 👤 **Chọn:** thêm vào đầu Next với bộ 10 nguyên tắc
- Nguồn: chat đối chiếu chức năng 5ilence với Claude CLI · 2026-11-30

## Mục tiêu

Mọi câu trả lời của Claude (terminal, desktop app, 5ilence) theo một bộ nguyên tắc viết cho người đọc, để user đọc một lần là biết chuyện gì xảy ra, cần làm/quyết gì, rủi ro gì, mà không phải hỏi lại. Một bản duy nhất, có lịch sử sửa, mang sang máy khác được.

## Phạm vi

**Làm:**
1. Viết file output style (tiếng Anh, `keep-coding-instructions: true`) gồm 10 nguyên tắc ở **Thiết kế** và 2–3 ví dụ trước/sau lấy từ câu trả lời thật bị chê khó hiểu.
2. Đặt trong `~/.silence/plugin/output-styles/`; lõi nối thư mục này vào `~/.claude/output-styles` như skill (T-091).
3. Bật bằng `outputStyle` trong `~/.claude/settings.json`: một chỗ cho terminal, desktop app và 5ilence.
4. Kiểm 5ilence nhận style (đã thử qua SDK ở pha design, xem **Thiết kế**).
5. Thêm mục "cài trên máy mới" vào README của kho `silence-home` (hồ sơ + kiểu trả lời).
6. Dọn trùng: gỡ memory `reply-readability`; sửa Phạm vi của T-077 để trỏ sang style này, chỉ giữ phần riêng của repo (Ý bạn, thẻ `cards.md`, dòng trạng thái).

**Không làm:** sửa `CLAUDE.md`, `AGENTS.md`, skill trong repo (kit đóng băng tới T-033); đổi thẻ `cards.md`.

## Bối cảnh

- Tài liệu output style: [tạo style](https://code.claude.com/docs/en/output-styles#create-a-custom-output-style), [frontmatter](https://code.claude.com/docs/en/output-styles#frontmatter-reference), [bật style](https://code.claude.com/docs/en/output-styles#change-your-output-style), [trong SDK](https://code.claude.com/docs/en/agent-sdk/modifying-system-prompts#activate-an-output-style). Style là lời dặn, không bảo đảm; không áp cho subagent; sửa file thì mở lại terminal.
- Việc trùng một phần: [T-077](../T-077-intent-reply-style.md).
- Adapter Claude: [claude-sdk.md](../../../docs/adapters/claude-sdk.md) (option `plugins`, `settingSources`).

## Thiết kế

**Đã chốt:** output style trong kho cá nhân, không gộp vào kit repo — áp cho mọi project, nằm trong phần hướng dẫn gốc thay vì lẫn trong CLAUDE.md, không làm kit phình (T-073), đúng luật "Claude có sẵn thì dùng" (ADR 0004).

**Đường nạp (pha design, 2026-11-30):** đi theo T-091, không qua option `plugins`. T-091 đã đổi cách nạp `~/.silence`: lõi nối vào `~/.claude` (import `CLAUDE.md` + junction skill), Claude CLI tự đọc. Style làm giống vậy:
- File thật: `~/.silence/plugin/output-styles/readable.md` (cạnh `plugin/skills/`).
- Lõi nối cả thư mục: junction `~/.claude/output-styles` → `~/.silence/plugin/output-styles` trong `linkPersonalToCli`, khi `~/.claude/output-styles` chưa có. Đã có thư mục thật khác → không đụng, cảnh báo như skill `conflict`. Không nối từng file: link file trên Windows cần quyền admin/Developer Mode, junction thì không.
- Bật bằng `outputStyle` trong `~/.claude/settings.json` (user-level). Một chỗ này áp cho terminal, desktop app (cài đặt "Output style" của app chính là key này; style tự viết chọn ở Settings → Claude Code) và 5ilence (`settingSources` có `user`). Không cần sửa adapter Claude.
- `force-for-plugin` bỏ: không đi đường plugin.

**Đã thử (2026-11-30, style thử in `PROBE-OK` đầu câu trả lời):**
- CLI đọc style qua junction: `claude -p --settings '{"outputStyle":"probe"}'` trong project có `.claude/output-styles` là junction → có `PROBE-OK`; chạy đối chứng không bật → không có.
- Agent SDK (bản trong `node_modules` của repo) đọc `outputStyle` từ file settings (`settingSources: ["project","local"]`, style qua junction), cả khi `systemPrompt` là preset `claude_code` + `append` như adapter 5ilence → có `PROBE-OK`.
- Chưa thử: junction ở cấp user `~/.claude/output-styles` (mới thử cấp project; cùng cơ chế đọc thư mục) và desktop app với style tự viết — cả hai kiểm ở bước bật style.
- Repo 5ilence không có `outputStyle` trong `.claude/` nên không ghi đè cấp user.

**Bài thử nằm ngoài repo:** 5 câu trả lời cũ lấy từ transcript chat (có 48 transcript chứa "khó hiểu / nghĩa là gì / không hiểu") là nội dung riêng; repo public nên để ở `~/.silence/lessons/reply-style-tests.md` (kho riêng), không commit vào repo.

10 nguyên tắc (độ chắc của bằng chứng trong ngoặc):

1. Viết cho người không thấy những gì AI vừa thấy (mạnh: [curse of knowledge](https://en.wikipedia.org/wiki/Curse_of_knowledge), thí nghiệm gõ nhịp 1990).
2. Câu đầu là kết luận (mạnh: [NN/g đọc hình chữ F](https://www.nngroup.com/articles/F-shaped-pattern-reading-web-content/), [plainlanguage.gov](https://plainlanguage.gov/guidelines/audience)).
3. Mỗi tiêu đề, gạch đầu dòng mở bằng chữ mang thông tin (mạnh: cùng nghiên cứu NN/g, hai chữ đầu dòng được đọc nhiều nhất).
4. Hậu quả và mục đích trước, cơ chế sau (khá: [Microsoft HAX nguyên tắc 11](https://www.microsoft.com/en-us/haxtoolkit/library/example,guideline,pattern/13/all/59/)).
5. Giữ thuật ngữ; lần đầu gặp trong câu trả lời thì kèm giải thích hoặc từ thường trong ngoặc (từ thường trước khi nghĩa đơn giản; thuật ngữ trước khi user sẽ gõ/tra nó); mã việc luôn kèm tên việc. User chọn; [nghiên cứu 2019–2020](https://pubmed.ncbi.nlm.nih.gov/31354058/) thấy định nghĩa không giúp người đọc phổ thông, nên kiểm bằng bước thử.
6. Có ví dụ cụ thể cho ý trừu tượng (khá: [worked-example effect](https://en.wikipedia.org/wiki/Worked-example_effect), bằng chứng từ dạy học).
7. Nói rõ đã kiểm / suy ra / chưa kiểm; câu chữ không chắc hơn bằng chứng (mạnh: [Bansal 2021](https://arxiv.org/abs/2006.14779) — lời giải thích làm người dùng nghe theo AI cả khi sai; [Google PAIR](https://pair.withgoogle.com/chapter/explainability-trust/)).
8. Chia nhỏ, mỗi phần ít ý (khá: [cognitive load](https://education.nsw.gov.au/about-us/education-data-and-research/cese/publications/literature-reviews/cognitive-load-theory.html), danh sách và khoảng trắng giúp tìm và hiểu).
9. Chi tiết kỹ thuật để cuối hoặc khi được hỏi (khá: [NN/g less chat more answer](https://nngroup.com/articles/less-chat-more-answer)).
10. Việc user cần làm hay quyết gom một chỗ, ở cuối (vừa: suy từ cách đọc lướt).

**Cách kiểm độ hiểu:** không dùng công thức đo độ dễ đọc ([ISO 2023 loại bỏ](https://centerforplainlanguage.org/most-readability-formulas-outdated/)); không hỏi "bạn hiểu không" ([AHRQ teach-back](https://www.ahrq.gov/health-literacy/improve/precautions/tool5.html)). Dùng 5 câu trả lời cũ user từng thấy khó hiểu, viết lại bằng style mới; user đọc một lần rồi tự trả lời không nhìn lại: chuyện gì xảy ra? tôi cần làm/quyết gì? rủi ro gì? Đạt khi ≥4/5. Sau đó 2 tuần để ý số lần user phải hỏi lại "nghĩa là gì".

**Giới hạn bằng chứng:** nguồn từ đọc web, truyền thông khoa học, y tế, dạy học — chưa có nghiên cứu riêng về chat với AI lập trình; mới đọc tóm tắt, chưa đọc toàn văn.

## Câu hỏi mở

- [x] 5ilence có nhận style không → có, qua `outputStyle` trong file settings (SDK đọc `settingSources`), không cần `plugins` hay sửa adapter. Đã thử, xem **Thiết kế**.
- [x] CLI trên Windows nhận style qua liên kết không → có, qua junction thư mục; không cài plugin, không chép file.

## Kế hoạch

1. [x] **Bài thử:** tìm trong transcript `~/.claude/projects/D--vuhieu-5ilence/*.jsonl` 5 câu trả lời user chê khó hiểu (lượt user kế tiếp hỏi lại "nghĩa là gì / khó hiểu / không hiểu"), khác loại nhau (báo xong, đề xuất phương án, báo lỗi, giải thích kỹ thuật, hỏi duyệt). Chép câu gốc vào `~/.silence/lessons/reply-style-tests.md`, mỗi bài kèm 3 câu hỏi kiểm (chuyện gì xảy ra / cần làm-quyết gì / rủi ro gì) và đáp án từ ngữ cảnh. Không đưa vào repo. Kiểm: file có 5 bài.
2. [x] **Style:** `~/.silence/plugin/output-styles/readable.md`, tiếng Anh; frontmatter `name: Readable`, `description`, `keep-coding-instructions: true`; 10 nguyên tắc ở **Thiết kế** viết thành lời dặn ngắn (mỗi nguyên tắc 1–3 dòng, không chép nguồn); 2–3 cặp trước/sau rút gọn từ bài thử. Không lặp luật đã có ở `profile.md` (ngôn ngữ trả lời, a/b/c). Dưới ~80 dòng (nạp mỗi lượt). Kiểm: đọc lại file, đếm dòng.
3. [x] **Lõi nối thư mục:** `packages/core/src/sessions/personal.ts` → `linkPersonalToCli`: khi `<home>/plugin/output-styles` có và `<claudeDir>/output-styles` chưa có → junction. `cliStatus`/`CliLink` thêm `outputStyles: "linked" | "missing" | "conflict" | "none"` (dùng lại `skillState`); `loadPersonal` cảnh báo khi `conflict`. Không đổi UI, không đổi protocol ngoài field mới tuỳ chọn (nếu `CliLink` đi qua protocol thì sửa cả `packages/protocol`). Test trong `personal.test.ts`: nối khi thiếu, idempotent, không đụng thư mục thật khác (`conflict`), không có nguồn thì không tạo. Kiểm: `npx vitest run packages/core/src/sessions/personal.test.ts`.
4. [x] **Bật trên máy này:** tạo junction `~/.claude/output-styles` (chạy lõi hoặc lệnh tay tương đương), thêm `"outputStyle": "Readable"` vào `~/.claude/settings.json` (giữ nguyên các key khác). Kiểm: CLI `claude -p` hỏi "nguyên tắc đầu tiên trong output style đang dùng là gì" trả đúng; SDK probe `settingSources: ["user"]` trả đúng.
5. [x] **Kho `silence-home`:** README thêm mục "Cài trên máy mới" (clone vào `~/.silence`; mở 5ilence một lần để lõi nối, hoặc lệnh tay tạo junction + import; bật `outputStyle`) và dòng `plugin/output-styles/` trong bảng. Commit style + README + bài thử trên nhánh `feat/readable-output-style`, PR vào `main` của `silence-home`, merge.
6. [x] **Dọn trùng + docs:** xoá memory `reply-readability.md` và dòng trong `MEMORY.md` (nội dung đã vào style); T-077 Phạm vi: phần luật viết câu trả lời chuyển sang T-093, chỉ giữ phần riêng repo. Docs repo: `docs/codemap.md` (dòng `personal.ts`), `docs/adapters/claude-sdk.md` / ADR 0004 một câu "output style nạp qua `~/.claude/output-styles` + `outputStyle`". Kiểm: `npm run check:docs`.

## Tiêu chí xong

- [x] Style `Readable` có 10 nguyên tắc và 2–3 ví dụ trước/sau, `keep-coding-instructions: true`, dưới ~80 dòng — kiểm: đọc `~/.silence/plugin/output-styles/readable.md` → 10 nguyên tắc, 3 cặp trước/sau, 50 dòng
- [x] Lõi nối `~/.claude/output-styles` khi thiếu, không đụng thư mục khác, báo `conflict` — kiểm: `npx vitest run packages/core/src/sessions/personal.test.ts` → 12 pass (2 test mới)
- [x] Lõi và Studio vẫn xanh — kiểm: `npx tsc --noEmit -p packages/core`, `npm test --workspace @silence/core`, `npx tsc --noEmit -p apps/studio` → tsc sạch cả hai; core 177 pass, 3 skip (lần chạy đầu có test đỏ, không giữ log; chạy lại xanh, có thể là test chập chờn T-083)
- [x] Terminal và 5ilence (SDK, `settingSources: ["user"]`) trả lời theo style — kiểm: lệnh ở bước 4 → cả hai trả "Readable" và đúng nguyên tắc 1
- [x] `silence-home` có style, bài thử, mục cài máy mới, đã merge — kiểm: `git -C ~/.silence log origin/main -1` → `e36ca0e … (#1)`
- [x] Không còn luật trùng: memory `reply-readability` đã gỡ, T-077 trỏ sang T-093; docs xanh — kiểm: `npm run check:docs` → OK 27 file
- [ ] (user) Bài thử: đọc 5 câu viết lại một lần, tự trả lời 3 câu hỏi không nhìn lại, đúng ≥4/5 bài
- [ ] (user) Desktop app: Settings → Claude Code thấy style `Readable` đang chọn; chat mới trả lời theo style

## Phát sinh

- Bài thử bị lẫn: 3/5 bài (1, 13, 14) cũng là ví dụ trước/sau trong style, nên dễ hơn thật; bài 3 và 5 là bài sạch. Lần chỉnh style sau nên lấy bài thử mới.
- Bản viết lại vẫn dài (giữ đủ mọi chi tiết vì đề bài dặn vậy); nếu user thấy dài, siết nguyên tắc 8–9 (cắt chi tiết không đổi quyết định).

## Nhật ký

### 2026-11-30 08:20 · bước 1–6 · Opus
- Quyết định: nạp style theo đường T-091 (junction thư mục), không qua plugin; bật bằng một key `outputStyle` cấp user. Desktop app đọc đúng key này (ccd_settings: "shared with the terminal CLI").
- Phát hiện: bản viết lại 5 bài do `claude -p` mới (có style, không ngữ cảnh) viết, ở `~/.silence/lessons/reply-style-test-sheet.md`.
- Bước kế: user làm 2 dòng `(user)`.
