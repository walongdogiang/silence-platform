---
description: Spec ô nhập chat — context usage, danh sách file, textarea, chọn mode, chọn model Claude + effort, cụm tool bên phải.
type: spec
code:
  - apps/studio/src/renderer/components/Composer.tsx
  - apps/studio/src/renderer/autoConfig.ts
  - apps/studio/src/renderer/modes.ts
  - apps/studio/src/renderer/models.ts
  - apps/studio/src/renderer/contextUsage.ts
  - apps/studio/src/renderer/pastedImages.ts
  - apps/studio/src/renderer/imageStore.ts
  - apps/studio/src/renderer/components/ImageLightbox.tsx
---
# Composer

Bám Cursor chat input. File: `components/Composer.tsx`.

## Cấu trúc (trên → dưới)

1. **Context Usage panel** — chỉ khi bấm vòng gauge.
2. **Files + Review** — chỉ khi `files.length > 0` (tree workspace). Ẩn khi 0 Files.
3. **Ảnh dán** — chỉ khi có ảnh (xem "Paste an image").
4. **Textarea** — placeholder theo ngôn ngữ UI (`composer.placeholder` trong `i18n.ts`): EN `Plan, Build, / for skills, @ for context`, VI `Lập kế hoạch, xây dựng, / để dùng skill, @ để thêm ngữ cảnh`.
5. **Hàng dưới:** mode + model (trái) · tools (phải).

## Mode

Hai menu riêng, chọn độc lập: **cách làm việc** (mode, nút cam) và **mức quyền** (chế độ quyền, ngay sau).

Thứ tự menu mode: **Ask → Agent → Plan → Debug → Review**. Icon: MessageCircle, Infinity, List, Bug, GitCompare. **Debug** và **Review** chưa làm: hiện trong menu nhưng mờ, không bấm được, tooltip "Coming soon"; không có mode id hay logic nào. Không còn MultiTask.

**Permission mode** (`components/PermModeMenu.tsx`), ngay sau menu mode, trước model: **Auto · Manual · Accept edits · Bypass permissions** (Auto là mặc định nhưng không ghi chữ "mặc định"), mô tả ở tooltip. Bypass mờ khi lõi TS chưa chạy (`core.status`); Bypass còn cần công tắc trong Settings → Quyền (bấm mục mờ mở Settings). Đang ở Bypass thì nút trigger **đỏ** thường trực. Chọn ở đây hay ở Settings là cùng một giá trị (`silence.permission.mode`), áp ngay cho phiên đang mở (`session.set_permission`) và gửi lại trước mỗi lượt. Chi tiết: `docs/security/permissions.md`.

**Worktree** (`WorktreeMenu` trong `components/Worktree.tsx`, chỉ khi lõi TS chạy và có workspace), sau menu chế độ quyền: **Worktree: auto** (mặc định; tách khi chat khác đang chạy hoặc để lại thay đổi chưa commit) · **luôn tách** · **không tách**. Chọn trước tin nhắn đầu tiên (đổi thì Studio tạo lại session còn trống); sau đó nút khoá (🔒) và ghi **Trong worktree** nếu chat đang chạy trong worktree.

Nút trigger: pill 22px, `border-radius: 999px`, nền `--accent`, chữ/icon `--on-accent` (đen trên copper). Nút model **sát phải** mode, **không viền**.

Mỗi mode gửi đúng `mode` cho lõi (`packages/core/src/sessions/manager.ts`; Ask chỉ đọc: `permissions/modes.ts::askModeAllows`). Hover mục menu hiện mô tả.

| Mode | `mode` | Hành vi |
| --- | --- | --- |
| Ask | `ask` | Chỉ đọc: đọc, tìm kiếm, shell chỉ đọc. Lõi TS ép ở mọi chế độ quyền (`askModeAllows`, `docs/security/permissions.md`); Engine Rust ép bằng `SessionMode::read_only`. Gõ yêu cầu sửa thì hiện gợi ý **Send with Agent**. |
| Plan | `plan` | Chỉ đọc + `submit_plan`. Lõi cưỡng chế ở mọi CLI (T-103.9). Nộp plan dừng lượt, chat vẫn ở Plan (Claude không còn tự thoát plan mode); Claude nộp rỗng thì banner lấy nội dung từ file plan Claude vừa ghi (`~/.claude/plans/*.md`, lõi cho ghi riêng file này) hoặc câu trả lời cuối; Codex/agy không có công cụ nộp plan nên câu trả lời cuối của lượt là plan. Banner: **Approve plan** (chuyển Agent và gửi tin "Plan approved — implement.") và **Comment / revise** (giữ Plan, model nộp lại plan). |
| Agent / Code | `agent` | Đủ tool; ghi qua permission + diff. |
| Debug, Review | không có | Chưa làm (mục mờ). |

Ask có thêm tool `suggest_mode` ở Engine Rust (xem "Gợi ý đổi mode" trong `chat.md`; gợi ý sang mode không còn trong menu bị bỏ qua). Mode chỉ đọc (Plan/Ask): không có `write`/`edit`/`shell`/`task`, chỉ MCP tool có `readOnlyHint`; Engine từ chối tool ghi kể cả khi model tự gọi. Sub-agent ghi file luôn đi qua permission + diff như agent chính. Mode được đồng bộ bằng `session.set_mode` trước mỗi `session.prompt`.

## Chọn AI (T-103.5)

- Nút **Claude ▾** (`cli-trigger`, kiểu như nút model) đứng ngay trước nút model, chỉ khi lõi chạy và đã có phiên. Menu: Claude, Codex, agy (tên sản phẩm, không dịch), ✓ ở AI đang chọn. Tooltip: AI trả lời từ tin kế; AI mới nhận các lượt nó chưa thấy.
- Lựa chọn là của **chat** (`ChatThread.cli`, lưu cùng lịch sử; thiếu = Claude) và áp từ tin kế: Studio gửi `cli` trên mọi `session.prompt`; lõi đổi CLI giữa hai lượt và gửi phần chuyển giao (`docs/adapters/protocol.md` → Đổi AI giữa chat). CLI chưa cài hay không mở được → thẻ lỗi trong chat, lõi giữ CLI cũ.
- Chọn Codex hoặc agy: nút model hiện `<CLI> default model`, bị khoá (`disabled`, tooltip giải thích danh sách là của Claude), không hiện effort, không chặn gửi ảnh theo `vision`. Về Claude thì model + effort đã chọn dùng lại.
- Chưa có: tên AI dưới mỗi câu trả lời (T-124).

### Hết quota (T-103.7)

- Quota là của tài khoản: Studio giữ AI nào đang hết cho **cả app** (`renderer/quotaState.ts`, `localStorage` `silence.quota`), từ sự kiện `quota` của mọi chat và AI phụ. `exhausted` bật; `ok`/`warning` tắt; qua `resets_at` thì tắt (hẹn giờ); một lượt của AI đó kết thúc `completed` tắt báo cáo cũ hơn lượt (agy không gửi báo cáo quota).
- AI của chat đang hết → dải `QuotaBar` ngay trên ô nhập (cùng khổ với dải worktree): **Claude usage limit reached · resets 3:00 PM** (không có giờ thì bỏ phần sau; quá 24 giờ thì kèm thứ), nút **Switch to Codex** / **Switch to agy** (chỉ đổi AI của chat như menu Chọn AI, không gửi lại; AI cũng đang hết vẫn bấm được, ghi thêm `(also out · resets …)` / `(also out)`), nút × ẩn tới báo cáo mới. Không chặn gửi, không tự đổi AI.
- Trong lúc AI của chat đang hết, thẻ lỗi không có nút Retry.

## Model và Effort

Từ T-034 menu model chỉ còn model Claude (Codex/agy chạy model mặc định của chúng, xem **Chọn AI**); Auto (chọn model theo việc), nguồn model (OpenRouter / Claude API / Claude CLI), API key và trần chi phí đã gỡ cùng Engine Rust.

- **Danh sách**: `models.list` của lõi (`packages/core/src/models/catalog.ts`). Có phiên Claude đang chạy thì lấy đúng danh sách Claude Code báo (`Query.supportedModels()`), chưa có thì dùng danh sách cố định Opus / Sonnet / Haiku / Fable. Studio tải lại danh sách khi mở app và sau mỗi lượt xong. Không còn công tắc bật/tắt từng model.
- **Mặc định / Default** luôn là dòng đầu (icon ✦): không gửi model, Claude Code dùng model mặc định của user. Trong code giá trị này vẫn là `auto`.
- Id trong picker: alias giữ dạng cũ `claude-opus@cli` để lựa chọn đã lưu không mất; main đổi về alias (`opus`) trước khi gửi lõi (`toCoreModel` trong `main/coreRoute.ts`). Id khác (`sonnet[1m]`, id đầy đủ) đi nguyên.
- Menu model chỉ hiện tên model (`modelName`); tooltip khi rê chuột ghi mô tả ngắn.
- Dòng **Effort** cuối menu, có cho mọi model Claude: Low / Medium / High / Extra / Max. Submenu dùng `position: fixed` (không bị khung chat cắt), đặt bởi `placeSubmenu`: bên phải menu model nếu đủ chỗ, không thì bên trái (chevron đổi hướng), không bên nào đủ thì đè lên menu; Esc đóng. Badge pill **Recommended** ở `default_effort` (Medium); Max có pill cảnh báo `--warning` ("Highest usage"); dấu ✓ màu `--accent`. Chưa chọn mức (`auto`) thì không gửi effort.
- Trigger: tên model rút gọn (bỏ tiền tố `Claude `) màu `--text-primary`; cách 6px là mức effort đang dùng màu `--text-secondary`; chevron `--text-muted`. Model + effort lưu ở `localStorage` (`silence.composer.pick.v1`); model không còn trong danh sách → về Mặc định; đổi model mà mức effort không hỗ trợ → về `auto`.
- Đồng bộ trước mỗi `session.prompt`: `session.set_model`, `session.set_mode`.
- **Chi phí phiên này** trong panel Context Usage: cộng từ event `cost`, lưu theo thread (`localStorage` `silence.auto.spend.v1`, `autoConfig.ts`), còn sau reload.

## Cụm phải

| Trạng thái | Icon |
| --- | --- |
| Ô trống | gauge context · kẹp giấy (tệp) · mic (chưa gắn) · waveform (chưa gắn) |
| Có chữ (`prompt.trim()`) hoặc có ảnh dán | gauge · kẹp giấy · **mũi tên Enter** (ẩn mic + waveform) |

- **Vòng gauge** = Show context usage, **không** phải Image. Tooltip CSS (không native Windows): `Context · 6.2K / 1M (1%)`.
- **Context của một đoạn chat** = những gì model nhận ở request kế tiếp của session đó. Lấy từ `session.context` (`{ session_id, mode, model }` — mode/model đang chọn trên UI, vì UI chỉ đồng bộ sang session lúc gửi). **None** dùng `cost.summary`: đó là tổng input token mọi lần gọi của mọi session (số 382K cũ là lỗi này).
  - Các phần: System prompt (`SYSTEM` + system theo mode) · Rules (workspace, `org::system_append`) · Tool definitions (built-in + `submit_plan`/`suggest_mode`/`task`) · MCP tools · Summarized (ghi chú do `compact_if_needed` chèn) · Conversation (user/assistant/tool).
  - Mẫu số = cửa sổ context mà Claude báo trong `session.context`. Không hard-code 256K.
  - Đo vs ước lượng: sau mỗi lần gọi model, Engine lưu `input + output` provider báo về → tổng là số đo, các phần chia theo tỷ lệ ước lượng. Chưa có lượt nào → ước lượng chars/4, hiển thị `~`.
  - Chat trống = System + Rules + Tools (vài nghìn token).
  - Màu: thường < 70% · `--warning` ≥ 70% (Engine tự tóm tắt ở 70%) · `--error` ≥ 90%.
  - Làm mới khi đổi session/thread, mode, model và khi lượt kết thúc. Lỗi (session không còn sau khi Engine restart) → gauge trống đến lượt gửi kế tiếp.
- Panel usage: tổng `used / window`, thanh màu theo phần, chỉ liệt kê phần > 0, dòng ghi chú "Measured on the last turn" / "Estimate".
- Hạn chế đã biết: mở lại thread sau khi khởi động lại app → Engine tạo session mới chưa replay lịch sử, nên context chỉ còn phần nền (đúng với cái model thấy). Chi phí `cost.summary` vẫn là tổng toàn cục.
- Enter xóa ô **ngay**. Nút gửi disable nếu chưa session/busy.
- Khi `busy`: nút gửi đổi thành nút **Dừng** (hình vuông, `aria-label="Dừng"`) → `session.abort`; Engine phát `done` (stop=abort) thì tắt busy. Mic/waveform ẩn trong lúc chạy.

## Ảnh (dán, kéo-thả, chọn file)

- Ba cách thêm, cùng đi qua `addFiles` → `imagesFromFiles` (`pastedImages.ts`):
  - **Ctrl+V** vào textarea. Chữ dán vẫn như cũ; clipboard có ảnh thì không dán chữ kèm.
  - **Kéo-thả** ảnh vào khung composer (viền `--accent` khi đang kéo).
  - Menu kẹp giấy → **Add images…** (hộp thoại chọn file, nhiều ảnh).
- **Tự thu nhỏ:** cạnh dài > 2048px hoặc file > 5 MB → vẽ lại bằng canvas ở 2048px, ra PNG; vẫn > 5 MB → WebP 0.85. GIF giữ nguyên (animation) nên GIF > 5 MB vẫn bị từ chối.
- Thumbnail 56px phía trên textarea: bấm để **phóng to** (lightbox), nút × ở góc để bỏ. Tối đa **4 ảnh × 5 MB** sau khi thu nhỏ, PNG/JPEG/GIF/WebP; vượt giới hạn → dòng `composer-hint` báo lý do. Giới hạn khớp `crates/runtime/src/images.rs`.
- Trước khi gửi ảnh, UI gọi `ping`: Engine protocol < `0.1.7` (build cũ, vd. chỉ renderer được hot-reload) bỏ qua `images` im lặng → báo lỗi "chưa nhận ảnh… chạy lại `npm run studio`", trả lại chữ + ảnh.
- Gửi: `session.prompt` thêm `images: string[]` (`data:image/...;base64,...`). Chỉ có ảnh, không chữ vẫn gửi được. Xoá ảnh cùng lúc với xoá ô; RPC lỗi thì trả lại cả chữ lẫn ảnh. Retry chỉ gửi lại chữ.
- Model không có `vision` (catalog) → hint "`<model>` không đọc được ảnh." + nút **Use the default model**, Enter/nút gửi bị chặn. Mọi model Claude trong `models.list` đều đọc được ảnh nên hiện hint này không xuất hiện.
- Engine lưu tin user có ảnh dạng content parts OpenAI (`text` + `image_url`). Model không vision ở lượt sau → gateway thay ảnh bằng ghi chú chữ. Context gauge tính mỗi ảnh ~1.6K token, không tính base64.
- Bong bóng tin user hiện ảnh (tối đa 220×160), bấm để phóng to.
- **Lịch sử:** `silence.chat.history` (localStorage) không lưu base64, chỉ `imageIds` + `imageCount`. Ảnh nằm trong IndexedDB `silence-images` (`imageStore.ts`, key = SHA-256 của data URL). Mở lại thread → điền ảnh từ IndexedDB; không còn → "N ảnh (không lưu trong lịch sử)". Mở app → xoá ảnh không thread nào trỏ tới. Lịch sử ghi trễ (~800 ms sau lần đổi cuối, `flushHistory` trong `App.tsx`) vì `threads` đổi theo từng token khi stream; ẩn hoặc đóng cửa sổ thì ghi ngay.

## Lightbox (`ImageLightbox.tsx`)

- Overlay toàn màn hình, nền tối. Đóng: Esc, click nền, nút ×; đóng thì focus về ảnh đã bấm.
- Nhiều ảnh trong cùng tin/composer: ←/→ (phím hoặc nút hai bên), đếm `2 / 3`.
- Click ảnh: vừa khung ↔ kích thước thật (cuộn khi lớn hơn khung).
- **Copy:** ảnh PNG vào clipboard (ảnh khác vẽ lại ra PNG). **Lưu:** hộp thoại lưu của Electron, tên `5ilence-image-<n>.<ext>`. Kết quả copy hiện ngay trên thanh lightbox.

## Files menu

Mở **lên** từ chip (khi có file; ô nhập nằm sát đáy cửa sổ nên mở xuống sẽ bị cắt) hoặc lên từ kẹp giấy (khi 0 file, chỉ usage). Nền `--surface-3` có bóng (không trùng nền ô nhập), cao tối đa `min(380px, 55vh)` rồi cuộn. “Show context usage” một dòng, `min-width: 240px`. Rule CSS viết `.mode-menu.files-menu` để thắng `.mode-menu` (khai báo sau, có `bottom`).
