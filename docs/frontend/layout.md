---
description: Spec khung cửa sổ Studio — TitleBar, Explorer cột trái, Chat Workspace, tab, lịch sử, DiffPane, cột pane phải (Terminal, Output, Ports, Xem trước), grid, cờ shell trong localStorage.
type: spec
code:
  - apps/studio/src/renderer/App.tsx
  - apps/studio/src/renderer/components/TitleBar.tsx
  - apps/studio/src/renderer/components/ChatTabBar.tsx
  - apps/studio/src/renderer/components/ChatHistoryPanel.tsx
  - apps/studio/src/renderer/components/chatMenu.tsx
  - apps/studio/src/renderer/components/DiffPane.tsx
  - apps/studio/src/renderer/components/Explorer.tsx
  - apps/studio/src/renderer/fileTree.ts
  - apps/studio/src/renderer/fileIcons.ts
  - apps/studio/src/renderer/components/SidePanel.tsx
  - apps/studio/src/renderer/components/PreviewPane.tsx
  - apps/studio/src/main/preview.ts
  - apps/studio/src/renderer/components/settings/SettingsDialog.tsx
  - apps/studio/src/renderer/components/settings/ProfileSection.tsx
  - apps/studio/src/renderer/monaco.ts
---
# Layout & shell

Tham chiếu Cursor IDE (không phải Agents Window). Viewport desktop; không scale cả cửa sổ như ảnh.

## Khối

```mermaid
flowchart LR
  TB[TitleBar — panel / Xem trước / Chat / Evals / Số liệu / Settings]
  subgraph chat [Chat Workspace]
    TAB[Tab ngang]
    WS[Hội thoại + composer]
    HZ[History]
  end
  PANE[Cột pane: Terminal · Output · Ports · Xem trước · …]
  EX[Explorer — cây thư mục, Ctrl+B]
  TB --> chat
  EX --- chat
  chat --- PANE
```

- **TitleBar** (`TitleBar.tsx`): full width, `-webkit-app-region: drag`. Logo, menu File…Help, ← →, tên folder, **Toggle Primary Side Bar → Toggle Panel → Xem trước → Chat → Số liệu → Settings**, − □ ×. Icon **Số liệu** (`BarChart3`, chỉ khi lõi TS chạy) mở trang Số liệu thay khung chat (`MetricsPage.tsx`, roadmap 1.10): ô thống kê của 5ilence (lượt, báo xong sai, vòng sửa, nhắc lại, token, chi phí ước tính), báo cáo quota gần nhất, bảng **5ilence so với Claude trần** (chỉ những gì cả hai bên ghi lại; báo xong sai và vòng sửa chỉ có ở 5ilence), bảng theo project và theo ngày; chọn 7 / 30 / 90 ngày, nút Tải lại. Chỉ dùng token chữ, không có màu chuỗi. Icon Chat (sau panel) bật/tắt **cả** Chat Workspace. Icon Evals chỉ hiện ở checkout có `evals/`, mở trang Evals thay khung chat và hiện chip tiến độ khi đang chạy (`evals.md`). Nút panel (`PanelRight`, Ctrl+J) bật/tắt **cột pane**; icon **Xem trước** (`Globe`, Ctrl+Shift+B) mở cột ở tab Xem trước (đang ở tab đó thì đóng cột).
- **Cột pane** (`SidePanel.tsx`): cột thứ ba của `.shell`, **ngoài cùng bên phải**, sau Chat Workspace (không chèn giữa chat và lịch sử), cao từ dưới TitleBar tới đáy. Không còn panel dưới. Tab (cuộn ngang khi hẹp): Terminal · Output · Ports · **Xem trước** · Trình duyệt agent · Problems · Debug Console (hai tab cuối chưa gắn). Bề rộng mặc định 520px, kéo mép trái để đổi (360px tới 70% cửa sổ), nhớ ở `silence.shell.paneWidth`. Đầu cột: nút **phóng to** (ẩn tạm Chat Workspace, bấm lại thì trả về; đóng cột thì thôi phóng to) và **đóng**. Ẩn Chat Workspace khi cột đang mở thì cột chiếm hết bề ngang. **Theo từng chat** như Claude desktop (T-099, `paneByChat.ts`): cột mở/đóng và tab đang chọn nhớ riêng cho mỗi chat ở `silence.shell.paneByChat` (tối đa 200 chat sửa gần nhất); chat mới thì cột đóng, tab Terminal; đổi chat thì cột theo chat đó. Bề rộng và phóng to vẫn chung cửa sổ.
  - **Terminal:** mỗi chat một shell ở thư mục của chat (worktree nếu chat bị tách). Một xterm dùng chung, nội dung giữ **theo chat** (`terminalBuffers.ts`, ~256 KB mỗi chat, bỏ phần cũ nhất): output của chat chạy nền vẫn được lưu; đổi chat thì khung xoá và hiện lại phần của chat đó. Nội dung mất khi tắt Studio. Terminal tự `fit` khi đổi bề rộng và báo cỡ cho shell (`terminal.resize`, chỉ chat lõi), nên lệnh xuống dòng theo bề rộng khung. Mở một chat lõi thì shell của nó được bật nếu chưa có (`terminal.start` với `if_missing`); chat của lần chạy trước (lõi không còn biết) hiện dòng mờ "Terminal sẽ mở khi chat chạy lại (gửi một tin)." Cột không tự mở khi có output.
- **Xem trước** (`PreviewPane.tsx`, main `main/preview.ts`): trang localhost thật trong một `WebContentsView` của cửa sổ, main vẽ đè đúng ô giữ chỗ (renderer gửi toạ độ qua `ResizeObserver`). Thanh trên: ← → ⟳ (đang tải thì ✕ Dừng), ô địa chỉ (Enter; thiếu scheme thì thêm `http://`), mở bằng trình duyệt ngoài, DevTools (F12 khi focus trong trang). Chỉ mở `localhost` / `127.0.0.1` / `[::1]`: gõ địa chỉ khác → dòng giải thích + nút "Mở bằng trình duyệt". Tải lỗi → "Không tải được … Dev server đã chạy chưa?" + Thử lại. Trống → gợi ý gõ `localhost:5173`. Nhớ URL gần nhất theo workspace (`silence.preview.urls`), mở lại khi tab hiện lần đầu. Đổi chat không xoá trang (pane theo cửa sổ). Link localhost trong câu trả lời và URL ở hàng Ports mở vào đây; **Ctrl+click** link thì ra trình duyệt ngoài. Lớp phủ DOM (hộp thoại, menu, toast, lightbox, menu TitleBar) chạm vùng trang → ẩn trang, hiện ảnh chụp mờ; hết lớp phủ thì hiện lại. Ctrl+J / Ctrl+Shift+B / Ctrl+Alt+U vẫn chạy khi focus trong trang (main chuyển phím về renderer).
- **Trình duyệt agent** (`SidePanel.tsx` → `BrowserPane`, logic `renderer/browserView.ts`): chỉ xem, phản chiếu trình duyệt headless của agent (`browser_*`) ở chat đang mở. Thanh trên: URL (link mở vào Xem trước, chỉ loopback), tiêu đề trang, badge "N lỗi console" (đỏ) và "N request lỗi" khi có. Dưới: ảnh JPEG nhỏ của viewport (1280×800) sau mỗi lần mở / bấm / đọc / chụp, `object-fit: contain`. Nguồn: event `browser` (không ghi log phiên); `url` rỗng = agent đã đóng → về trạng thái trống. Đổi chat thì xoá. Panel không tự mở khi agent dùng trình duyệt.
- **Không** cột icon dọc trái (activity bar).
- **Explorer** (`Explorer.tsx`, logic `fileTree.ts`, icon `fileIcons.ts`; T-084): cột **ngoài cùng bên trái**, ngoài `.shell` (bọc chung trong `.shell-row`), cao từ dưới TitleBar tới đáy. Ẩn/hiện bằng nút `PanelLeft` đầu tiên bên phải TitleBar (tooltip `Toggle Primary Side Bar (Ctrl+B)`), mục View → Ẩn/hiện cây thư mục, hoặc **Ctrl+B** (bỏ qua khi focus trong terminal vì shell dùng Ctrl+B; chạy được khi focus trong Xem trước). Nhớ `silence.shell.explorer` (mặc định hiện) và bề rộng `silence.shell.explorerWidth` (mặc định 240px, kéo mép phải 180–480px).
  - **Đầu cột:** tên workspace (chữ hoa nhỏ), nút **Thu gọn thư mục**, **Làm mới**; dưới là ô **Lọc file** (lọc theo tên, không phân biệt hoa thường, giữ thư mục cha, thư mục khớp thì giữ cả nội dung, mở hết khi đang lọc; Esc xoá, ↓ vào cây). Lần đầu gõ, cột đọc một lần `fs.tree` tối đa 5000 mục (tách khỏi danh sách 400 mục cho composer) và lọc trên đó, nên tìm được cả file trong thư mục chưa mở; repo quá 5000 mục thì cuối kết quả lọc có dòng "Chỉ hiện N mục đầu.".
  - **Cây (T-085):** đọc từng thư mục bằng `fs.list` (một cấp, `{ name, dir }`, bỏ mục bị gitignore và `.git`) lúc thư mục được mở; gốc đọc khi mở cột / đổi workspace, thử lại một lần nếu lõi chưa sẵn. Không giới hạn số mục, thư mục rỗng vẫn là thư mục (có mũi tên). Thư mục đang đọc hay đọc lỗi có một hàng con "Đang đọc file…" / "Không đọc được thư mục: …". Thu gọn rồi mở lại dùng dữ liệu đã đọc; **Làm mới** đọc lại gốc và các thư mục đang mở (giữ nội dung cũ tới khi có kết quả), bỏ dữ liệu thư mục đang đóng. Thư mục trước file, theo tên (không phân biệt hoa thường, số theo giá trị). Mỗi hàng 22px: mũi tên, icon, tên; đường kẻ dọc cho mỗi cấp thụt lề (12px). Hàng của file đang mở trong DiffPane được tô `--accent-muted` và cây tự mở tới nó (đọc các thư mục cha chưa đọc). **Nhãn git (T-086):** `fs.git_status` (một `git status` cho cả workspace, không lấy khoá) cho mỗi file đổi một chữ như VS Code: `M` sửa (vàng, `--warning`), `A` thêm vào git hoặc tên mới khi đổi tên (xanh, `--success`), `U` chưa theo dõi (xanh), `D` đã xoá (đỏ, `--error`; file không còn trên đĩa nên chỉ thư mục cha có chấm); xung đột hiện `M`. Tên file cùng màu nhãn; tooltip Đã sửa / Đã thêm / Chưa theo dõi / Đã xoá. Thư mục chứa file đổi (kể cả thư mục chưa mở) có một chấm, màu theo ưu tiên `M` > `D` > `A`/`U`. Nhãn của diff đang mở (file chưa ghi xuống đĩa) đè lên nhãn git của đúng file đó. Đọc lại khi mở cột, bấm **Làm mới**, hết mỗi lượt chat và khi cửa sổ Studio được focus lại; ngoài repo git thì không có nhãn. Tự cập nhật khi file đổi (theo dõi thư mục) là T-109.
  - **Icon:** SVG chép từ material-icon-theme (MIT, `assets/file-icons/LICENSE.material-icon-theme`), nạp cục bộ. Tra theo tên file chính xác → mẫu tên (`.env*`, `vite.config.*`, `*.test.ts`…) → đuôi → icon file chung; thư mục đặc biệt (`src`, `public`, `dist`, `node_modules`, `.git`, `.github`, `docs`, `test`, `images`/`assets`, `scripts`, `.vscode`, `.claude`, `config`, `components`, `lib`, `utils`) có icon riêng bản mở/đóng. Thêm loại mới: chép SVG vào `assets/file-icons/` và thêm dòng vào bảng trong `fileIcons.ts` (test kiểm SVG có đủ).
  - **Phím** (cây có focus): ↑ ↓ Home End đi; → mở thư mục / vào con; ← đóng / ra cha; Enter hoặc Space mở file / bật tắt thư mục. Bấm file → `openFile` → DiffPane.
  - Chưa có workspace → "Chưa mở thư mục nào." + nút **Mở workspace**. Không có: tạo/xoá/đổi tên file, kéo thả, menu chuột phải, cây theo worktree của chat (T-082).
- **Chat Workspace** (khi hiện): hàng tab ngang trên khung chat + hội thoại giữa + lịch sử phải. Tab không đè panel lịch sử.
- **Thanh Agents** (panel lịch sử phải): nút góc trên phải ẩn/hiện panel — tooltip `Toggle Agents Side Bar (Ctrl+Alt+U)`. Khi ẩn, nút hiện lại ở cuối hàng tab. Không xóa lịch sử.
- **Ẩn Chat Workspace:** titlebar còn; vùng giữa trống. Bấm icon Chat lại để hiện cả khối.
- **Tab ngang** (`ChatTabBar.tsx`): icon bong bóng + tiêu đề + nút đóng; nút + = New Agent. Đóng tab không xóa lịch sử. Click lịch sử → mở/focus tab. **Menu chuột phải** (cũng Shift+F10 / phím Menu) trên tab, cùng kiểu và cùng mục dựng chung với menu ⋯ ở lịch sử (`chatMenu.tsx`): Đổi tên (R) · Fork (F) · Ghim (P) | Copy dạng Markdown · Copy session ID | Đóng tab · Đóng các tab khác · Đóng các tab bên phải · Đóng tất cả tab | Lưu trữ (A). Ghim theo nghĩa lịch sử (đưa lên nhóm Đã ghim), không phải ghim tab. Không có Xoá ở menu tab. **Đổi tên tại chỗ:** double-click tab hoặc mục Đổi tên → ô nhập trên tab (Enter lưu, Esc huỷ, mất focus = lưu), cùng đường `renameThread` như lịch sử. **Chuột giữa** trên tab = đóng tab. Hàm `closeTargets` (`chatMenu.tsx`) tính tab cần đóng; `closeTabs` ở `App.tsx` chọn tab kế khi tab đang mở bị đóng.
- **Settings** (`settings/SettingsDialog.tsx`): nút Settings trên TitleBar (và Customize ở lịch sử, chip "More") mở **hộp lớn giữa màn hình** (~980×700, nền mờ; Esc / × / bấm nền để đóng; Tab không thoát ra ngoài hộp). Cột trái: ô **Tìm cài đặt**, rồi Chung · Giao diện · Trò chuyện · Hồ sơ · Thông báo · Quyền · Dữ liệu, ngăn cách, Phím tắt · Giới thiệu; mục cuối nhớ ở `silence.settings.section`. Bên phải: các hàng `SettingRow` (nhãn + mô tả bên trái, điều khiển bên phải). Tìm kiếm khớp nhãn/mô tả theo ngôn ngữ UI và từ khoá hai thứ tiếng, không phân biệt dấu (`settingsIndex.ts`); bấm kết quả → mở mục, cuộn tới hàng và nháy. Giao diện / ngôn ngữ / quyền áp dụng ngay. Tuỳ chọn không thuộc giao diện nằm ở `prefs.ts` (`silence.prefs.v1`):
  - **Chung:** Mở lại các tab chat lần trước (tắt = mở với chat trống).
  - **Giao diện → Code & terminal:** font, cỡ chữ (12–15), minimap cho editor/diff và terminal; terminal lấy màu từ token theme.
  - **Trò chuyện:** chế độ xem mặc định (Gọn · Suy nghĩ · Chi tiết, xem `chat.md`), phong cách trả lời (`session.set_style` trước mỗi lượt), tự đặt tên chat (huy hiệu **Tốn lượt gọi** cho mọi tuỳ chọn có gọi model; chỉ áp dụng chat Engine — chat lõi luôn lấy tên Claude tự đặt, xem `chat.md`).
  - **Hồ sơ** (`settings/ProfileSection.tsx`, chỉ đọc): hồ sơ cá nhân `~/.silence/profile.md` và skill cá nhân `~/.silence/plugin/skills/`, mỗi dòng ghi Claude CLI đã nạp chưa (lõi nối chúng vào `~/.claude` khi mở chat, T-091: dòng import trong `~/.claude/CLAUDE.md`, junction trong `~/.claude/skills/`), và cảnh báo (quá 60 dòng, có secret nên không nối, chưa nối, trùng tên skill). Mỗi dòng ghi đường dẫn và trạng thái (Claude CLI đã nạp / chưa nạp / không nạp / trống / chưa có file); nút **Tải lại**. Dữ liệu từ `profile.status` của lõi TS; lõi không chạy (lỗi khi khởi động) thì chỉ ghi "Cần lõi, mà lõi đang không chạy (xem Output…)". Sửa file ngay trong `~/.silence`, chat mới dùng bản mới.
  - **Quyền** (`PermissionsSection.tsx`): chế độ quyền Auto · Manual · Accept edits · Bypass (Bypass chỉ hiện khi bật công tắc **Cho phép chế độ Bypass permissions**; bật lần đầu có hộp cảnh báo, lưu `silence.permission.bypassEnabled` / `bypassAck`; tắt khi đang Bypass thì về Auto). Lõi TS chưa chạy thì Bypass mờ và có dòng giải thích. **Luật quyền**: danh sách allow / ask / deny từ lõi (`permissions.rules`) kèm nguồn (user / project / repo) và đường dẫn file để sửa; chỉ đọc. Sandbox, host mạng và "Quyền đã nhớ" của Engine Rust đã gỡ (T-034).
  - **Thông báo:** khi cần duyệt, khi agent xong (chỉ tên chat), nháy taskbar, giữ máy thức khi chạy (`powerSaveBlocker` ở main), nút Gửi thử. Chỉ báo khi cửa sổ không ở phía trước.
  - MCP: Claude Code tự đọc cấu hình MCP của nó (`claude mcp`, `.mcp.json`); Studio không còn mục Công cụ (T-034).
  - **Dữ liệu:** giữ lịch sử chat (Mãi mãi · 90 · 30 · 7 ngày, dọn khi mở Studio, chat ghim luôn giữ), Xoá toàn bộ (bấm hai lần), mở thư mục dữ liệu. Audit log không bao giờ bị xoá.
  - Không lấy từ Claude Code: bypass permissions (trái "không silent YOLO"), Remote Control (không bind LAN), branch/PR/cloud (5ilence không có luồng git). Không còn mục **Model** (danh sách model lấy từ Claude, xem `composer.md`). Settings không thay khung chat nữa.
- **Chat song song** (roadmap 1.11, lõi TS): mỗi chat có trạng thái lượt riêng (nhịp chạy, thẻ quyền, file của lượt), nên gửi tin ở chat này khi chat khác đang chạy được; vượt giới hạn **Lượt chạy cùng lúc** (Settings → Chung, mặc định 2) thì chat đó hiện dòng "Đang chờ lượt trống…". Chat chạy trong worktree riêng có dòng `WorktreeBanner` ở đầu khung chat, **một dòng**: "Worktree riêng · `<nhánh>` ← <base> · vì <lý do>" (quá dài thì cắt `…`); đường dẫn thư mục chỉ nằm trong tooltip và nút Copy ở cuối dòng. Thẻ `WorktreeCard` ngay trên ô nhập khi worktree có thay đổi: tiêu đề "N file đổi trong <nhánh>" (số ít/nhiều qua i18n), danh sách file `+/−`, **Gộp vào <base>** (xung đột thì liệt kê file, không đổi gì), **Giữ nhánh** (ẩn thẻ tới khi có thay đổi mới), **Bỏ** (hỏi xác nhận; xoá nhánh + thư mục, chat kết thúc). Gộp xong thẻ chuyển sang trạng thái xong: viền trung tính, icon ✓ xanh, "Đã gộp N file vào <base> (<commit>)" với danh sách file lúc gộp (nhánh lúc này không còn gì khác <base>), ghi chú chat vẫn làm tiếp trong worktree, chỉ còn nút **Đóng**; có thay đổi mới thì thẻ quay lại trạng thái gộp và chỉ tính phần đổi sau lần gộp trước (lõi dời `baseSha` lên đầu nhánh vừa gộp). Banner và thẻ rộng bằng cột chat (tối đa 760px, căn giữa như thẻ quyền), không tràn hết khung. Component ở `components/Worktree.tsx`.
- **History** (`ChatHistoryPanel.tsx`): New Agent, Search, Automations (chưa gắn), Customize → Settings, list thread theo ngày. Nhóm **Đã ghim** đứng đầu; chấm trạng thái hiện cho **mọi** chat đang chạy (nhiều chat chạy song song, roadmap 1.11; chấm `waiting` khi chat đó chờ duyệt quyền); khi lõi TS chạy có nhóm thu gọn **Claude desktop / terminal (n)** (session tạo ngoài 5ilence, `session.external`, tối đa 50, lọc theo ô tìm kiếm): bấm mở màn xem chỉ đọc (`ExternalSessionView.tsx`) với nút **Tiếp tục trong 5ilence** (chỉ khi đúng workspace đang mở; tạo chat mới, `session.create { resume_backend_session }`, từ đó Risk Engine, kiểm chứng và audit áp dụng); chat **lưu trữ** rời khỏi tab, nằm trong nhóm "Đã lưu trữ (n)" thu gọn ở cuối (search vẫn lọc). Mỗi dòng có nút ⋯ (hover) mở menu: Mở ở tab mới · Ghim (P) · Đánh dấu chưa đọc (U, chấm copper + tiêu đề đậm, tự xoá khi mở) · Đổi tên (R, double-click vẫn được) · Fork cả chat (F, khoá khi đang chạy lượt) · Copy dạng Markdown · Copy session ID · Lưu trữ (A) · Xoá (D, mở hộp thoại xác nhận: tên chat + số tin nhắn, focus sẵn ở Huỷ, Esc/bấm nền = Huỷ, có nút "Lưu trữ thay vì xoá" khi chat chưa lưu trữ; xoá xong hiện toast "Đã xoá · Hoàn tác" giữa trên cùng cửa sổ (không đè composer), có số giây còn lại và thanh đếm ngược 8 giây, rê chuột / focus vào thì dừng đếm, Ctrl+Z cũng hoàn tác và mở lại đúng tab cũ). Mũi tên lên/xuống, Esc đóng. Khi lõi TS chạy (T-032.5): **Lưu trữ / Bỏ lưu trữ** cũng lưu trữ phiên Claude (`session.archive`); **Xoá** chỉ xoá thật khi toast hết giờ hoặc bị đóng (hay một lần xoá khác thay nó), lúc đó lõi xoá cả phiên Claude (`claude --resume` không còn thấy) và log của 5ilence; hoàn tác thì không xoá gì; đóng app trong 8 giây thì chat chỉ mất khỏi Studio, phiên Claude còn. **Xoá toàn bộ** và **Giữ lịch sử chat** (Settings → Dữ liệu) cũng xoá phiên Claude của chat 5ilence; dọn chat cũ tính lần dùng cuối theo cả transcript Claude, không bao giờ đụng phiên tạo ngoài 5ilence.
- **Workspace chat:** chỉ hội thoại + composer. **Không** project header, sidebar hay context panel (các component cũ đã xoá).
- **DiffPane:** chỉ khi `(diff || file)` **và user chủ động mở** (`reviewOpen`): bấm card diff trong chat, chip file, hoặc mở file. Có diff mới thì chỉ hiện card trong chat, panel **không tự bật** (đang đóng thì giữ đóng; đang xem một file thì giữ). Đóng bằng ✕. Không hiện Changes rỗng. Có `diff` → `DiffEditor` before/after (readOnly, ẩn vùng không đổi, không overview ruler) kèm header file (đường dẫn trong dự án, nhãn `M`/`A`, `+N −M`); chỉ có `file` → editor thường. **Không** có danh sách file trong panel (T-088): file đổi chọn ở Explorer. Đang giữ một diff mà mở file khác (Explorer, chip trong chat) thì panel hiện file đó; mở đúng file của diff hoặc bấm card diff thì hiện lại diff (`visibleDiff` trong `DiffCard.tsx`). File đang xem được đọc lại khi lượt chat có diff mới. Xem file (không phải diff) giống VS Code: **chỉ đọc** (chưa có lưu file), tô dòng hiện tại, gập code (nút hiện khi rê chuột), tô cặp ngoặc và đường dẫn cặp ngoặc, sticky scroll. Ngôn ngữ chọn bằng `syntax.ts → languageFor` (cùng bảng với code block trong chat; `.gitignore`/`.dockerignore`… → ngôn ngữ `ignore` đăng ký ở `monaco.ts`, `.env*` → `ini`). Monaco nạp cục bộ (`renderer/monaco.ts`), không dùng CDN vì CSP chặn; theme `silence-dark`/`silence-light` đọc màu từ token CSS (kể cả màu chữ code từ `--syn-*`, nên cùng file trông giống code block trong chat) và đổi theo Appearance.
- Mở folder: File → Mở workspace (vẫn cần cho agent).

## Grid

`--sidebar-w: 264px`, `--context-w: 310px`.

- Chat hiện: `1fr | history`
- Chat ẩn: `1fr`
- Cột pane mở (lớp `.pane-open`, `--pane-w` inline): thêm `var(--pane-w)` ở cuối: `1fr | history | pane`, ẩn lịch sử thì `1fr | pane`. Chat ẩn hoặc phóng to (`.pane-max`): chỉ còn cột pane, `1fr`.

`overflow: hidden` trên workspace; composer `overflow: visible` để dropdown.

Thanh cuộn dọc (chat / Agents / cột pane Terminal·Output): thumb ~4px bo tròn, gần ẩn — hiện rõ khi hover; cuộn hội thoại trên `.chat-pane` (`docs/frontend/tokens.md`).

## Composer neo đáy

Trong `.chat-col`: `ChatPane` flex 1, `composer-stack` flex none, max-width 760px, căn giữa. Composer thuộc Chat Workspace.

## Shell flags (localStorage)

| Key | Ý nghĩa |
| --- | --- |
| `silence.shell.view` | `chat` (mặc định) hoặc `hidden` |
| `silence.shell.openTabs` | JSON mảng id thread đang mở |
| `silence.shell.history` | `1` = ẩn thanh Agents |
| `silence.shell.paneByChat` | JSON id chat → `{ open, tab, at }`: cột pane mở/đóng và tab theo chat (T-099; thay `silence.shell.panel` / `panelTab` cũ, xoá khi mở Studio) |
| `silence.shell.paneWidth` | Bề rộng cột pane (px) |
| `silence.preview.urls` | JSON workspace → URL Xem trước gần nhất (tối đa 30) |
| `silence.shell.workspace` | path folder |
| `silence.prefs.v1` | Tuỳ chọn Settings ngoài giao diện (`prefs.ts`): chat, code, thông báo, lịch sử |

Mở thread / New Agent: hiện Chat Workspace, hiện composer, focus textarea.
