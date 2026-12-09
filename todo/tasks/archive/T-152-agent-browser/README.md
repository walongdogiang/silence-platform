---
id: T-152
title: Trình duyệt cho agent trong Studio (kiểm web app / app Electron của project)
type: feature
status: done
area: [core, studio, docs]
size: L
model: opus
depends: [T-151]
created: 2026-12-08
updated: 2026-12-09
---

## Ý bạn

- 👤 **Hỏi:** app AI coding có Playwright thì có thao tác được trên project của tôi không, hay phải cài vào từng project.
- 🤖 **Trả lời:** kiểm nhanh khi đang code thì công cụ nằm trong app, không cài vào project; bộ test lâu dài mới cài vào project.
- 👤 **Chọn:** "A trước, B thiết kế" — việc này (B) chỉ viết đề xuất, chưa code.
- Nguồn: chat «T-112 Claude deny interrupt» (`local_1063f3ec`) · 2026-12-08
- 👤 **Chọn:** phương án a sau 3 lần tự rà + phản biện độc lập; duyệt các thay đổi luật quyền; làm T-152.1 trước · 2026-12-08

## Mục tiêu

Agent trong Studio (Claude, Codex, agy) tự mở web app hoặc app Electron của project, bấm thử, đọc lỗi console, chụp ảnh — mà không phải cài gì vào project. Model `opus`: quyết định kiến trúc + luật quyền.

## Phạm vi

**Làm:** các việc con dưới đây.
**Không làm:** điều khiển app native ngoài trình duyệt/Electron.

## Đọc trước

- Luật rủi ro có sẵn: `LOCAL_BROWSER` / `BROWSER_NOT_LOCAL` ở `packages/core/src/risk/classify.ts` (`case "browser_open"` …), `packages/core/policy/default_policy.yaml`, `docs/security/risk-catalog.md`, `docs/security/permissions.md` (dòng "Trình duyệt headless").
- Sự kiện `browser` trong protocol `packages/protocol/src/index.ts`; tab Browser `apps/studio/src/renderer/browserView.ts`, nhãn bước `apps/studio/src/renderer/chatMeta.ts`.
- Kênh công cụ lõi: `CoreTool` ở `packages/core/src/backends/types.ts`; Claude `backends/claude/coreTools.ts` (SDK MCP `silence`), Codex `dynamicTools` (`backends/codex/index.ts`), agy gửi `mcpServers: []` (`backends/agy/index.ts`). Đăng ký: `sessions/manager.ts` (`coreTools: [delegateTool(…)]`).
- Lịch sử: công cụ `browser_*` cũ chạy Playwright trong Engine Rust, bỏ ở T-035 (`docs/threat-model.md`, `docs/adapters/migration.md`).

## Thiết kế chung

**Đã chốt (2026-12-08): phương án a**, với các sửa ở mục "Lỗ hổng" và "Phản biện độc lập".


Phương án:
- **a) Lõi chạy Playwright, đưa `browser_*` thành core tool** (Khuyến nghị): dùng lại luật rủi ro `LOCAL_BROWSER` (localhost tự chạy, trang ngoài thì chặn), sự kiện `browser` và tab Browser đã có; một chỗ cho mọi CLI.
- **b) Cắm Playwright MCP có sẵn qua `mcpServers`:** nhanh nhất, nhưng lõi chỉ thấy `MCP_CALL` (luôn hỏi), không chấm được theo localhost; agy/Codex phải cấu hình riêng.
- **c) Chỉ cho Claude:** ít việc nhất, nhưng trái hướng đa AI (ADR 0007).
- Đã xét, bỏ: **lái tab Preview của Studio** (`apps/studio/src/main/preview.ts`, `WebContentsView`) qua CDP — không tốn dung lượng, user thấy trang thật, nhưng một trang mỗi cửa sổ (đụng nhau giữa các chat và với user), phải mở kênh lõi → main mới, và không mở được app Electron.

Chi tiết phương án a, bản sau tự rà (đã kiểm với code 2026-12-08):
- Thư viện: `playwright-core` 1.65.2 (không kèm trình duyệt, **14 MB** — đã đo). Chạy trong utility process của lõi; đã chạy thử dưới Node 20 và dưới Electron 33 (`ELECTRON_RUN_AS_NODE`, gần với utility process): mở Edge 158 headless mất ~3,2 s lần đầu.
- Trình duyệt: Edge/Chrome đã cài (`channel: "msedge"` rồi `"chrome"`), headless, profile tạm, không cookie. Không tải Chromium. Không có → công cụ trả lỗi rõ. Windows luôn có Edge.
- Công cụ (bản nhỏ nhất, 4 cái): `browser_open {url}`, `browser_act {action: click|fill|press|select, ref, value?}`, `browser_snapshot` (cây accessibility dạng chữ có mã `[ref=e3]` cho từng phần tử, `ariaSnapshot({ mode: "ai" })` — API công khai; cắt ~20k ký tự; kèm lỗi console/request hỏng mới từ lần trước). Agent bấm theo `ref` (`aria-ref=e3`), không tự viết selector: đã thử, selector theo vai trò (`role=button[name="A"]`) báo lỗi khi trang có hai nút cùng tên, còn `aria-ref` bấm đúng. Không có thao tác tải file lên (`setInputFiles`) vì nó đọc file trên máy, `browser_close`. Bỏ `browser_screenshot`/`browser_console` riêng: mỗi lần open/act lõi tự gửi ảnh nhỏ lên tab Browser (user luôn thấy), lỗi console nằm trong snapshot.
- Vòng đời: một trình duyệt mỗi chat, mở ở `browser_open` đầu; đóng khi chat đóng, khi lõi tắt, sau 10 phút không dùng; tối đa 3 trình duyệt cùng lúc (cái thứ 4 bị từ chối kèm lời nhắn, không đóng trình duyệt của chat khác đang thử dở). Lệnh trong một chat chạy lần lượt. Trần thời gian: điều hướng 30 s, thao tác 10 s (nút Dừng không ngắt được lệnh đang chạy, chỉ chặn lệnh kế).
- Trang: hộp thoại alert/confirm tự đóng và ghi vào snapshot; xin quyền (camera, vị trí…) bị từ chối, tải file bị huỷ, mở cửa sổ mới gộp vào tab hiện tại — như pane Xem trước (`docs/threat-model.md`).
- Ảnh cho model đọc: để T-152.4 (`CoreTool.run` hiện chỉ trả chữ).

Lỗ hổng tìm ra khi tự rà (kiểm bằng code):
1. **Ask/Plan không chặn được `browser_act`**: `askModeAllows` (`permissions/modes.ts`) cho qua mọi `kind: "agent"`, mà mọi core tool đều là `agent` → ở Ask, agent vẫn bấm/gõ được. Sửa: Ask/Plan **không có** công cụ trình duyệt (`askModeAllows` chỉ cho `delegate` trong nhóm `agent`). Rà lần 3 bỏ ý "Ask vẫn được mở/đọc trang": mở trang là chạy app (trang tự lưu, gọi API ghi dữ liệu khi tải), trái lời hứa "Ask chỉ đọc", mà lại cần thêm cờ `readOnly`. Đối chiếu Cursor (Ask mode của 5ilence làm theo Cursor; tra 2026-12-08, forum Cursor «Ask mode terminal commands», trả lời của nhân viên 2026-07→09): Ask bỏ sửa file và chạy MCP; shell trên Windows (không có sandbox OS) bị tắt hẳn kể cả `git status`. Trang Browser của Cursor không nói gì về Ask; nó mở mọi trang có duyệt, giữ cookie theo workspace. Bỏ trình duyệt khỏi Ask là cùng tinh thần "tắt thứ có thể gây tác dụng phụ khi không có sandbox".
2. **Taint lệch giữa CLI**: Claude coi mọi output `mcp__*` (kể cả `mcp__silence__*`) là không tin cậy (`isUntrustedOutput`), Codex thì không qua đường đó → cùng một trang, Claude bị taint còn Codex không. Kiểm lần 3: lệch có sẵn cả với `delegate` — Codex gửi `untrusted: false` (`backends/codex/index.ts`, chỗ trả kết quả core tool) trong khi docs nói kết quả `delegate` là "dữ liệu từ AI khác". Sửa: `CoreTool.run` trả cờ `untrusted`, cả hai adapter dùng cờ đó; `delegate` luôn `true` → chat Codex dùng `delegate` sẽ bị taint như Claude (đúng docs, nhưng lệnh shell sau đó trong lượt sẽ hỏi).
3. **Taint theo dữ liệu thật vào trang**: trang tải font/ảnh/script từ CDN là bình thường; nhưng trang nhận **dữ liệu** từ ngoài (fetch/XHR/WebSocket/iframe tới host không phải loopback) thì nội dung đó có thể chứa prompt injection → lượt bị taint (như luật cũ "trang rời khỏi máy"). Rà lần 3 thu hẹp: chỉ `browser_snapshot` mang nội dung trang tới model (`open`/`act` chỉ trả trạng thái, URL, tiêu đề, số lỗi), nên chỉ snapshot của trang đã nhận dữ liệu ngoài mới taint. Taint hết khi sang lượt mới (`manager.ts` đặt lại `tainted` mỗi lượt). Giá: project gọi backend ngoài mỗi lần tải trang thì sau snapshot, lệnh shell trong lượt đó sẽ hỏi. Điều hướng khung chính chỉ trong các cổng loopback đã duyệt; ra host khác thì chặn và ghi vào snapshot (luồng đăng nhập OAuth vì vậy không thử được — chấp nhận).
   - Đã thử, bỏ (vòng rà 2): chặn **mọi** request ra ngoài. Lý do bỏ: không thêm an toàn thật — agent ở Auto đã tự chạy được script trong workspace (`RUN_SCRIPT`, `BUILD_TEST` tầng `logged`) gửi dữ liệu ra ngoài, và dev server của project tự gọi ra ngoài từ phía server; `docs/security/backlog.md` đã ghi lỗ này chờ sandbox mạng. Trong khi đó chặn sẽ làm hỏng mọi app gọi API/backend ngoài (Supabase, Firebase…), và cần lớp chặn nhiều tầng (proxy, WebSocket, service worker, WebRTC, DNS prefetch) mà Edge có chính sách công ty còn ghi đè được.
4. **Hỏi một lần mỗi cổng localhost mỗi chat** — mục đích là chống **nhầm**, không chống agent xấu: agent đoán `localhost:3000` mà đó là server của project khác hoặc trang quản trị DB/Docker của user, rồi bấm "Xoá". Mã mới `LOCAL_BROWSER_NEW_PORT` (tầng `ask`), cổng đã duyệt nhớ trong phiên (đổi CLI giữa chat vẫn giữ). Mã này vào `never_remember` (không có nút "Luôn cho phép"), vì luật nhớ hiện không phân biệt cổng: `ruleMatches` (`permissions/rules.ts`) chỉ so tên công cụ, và tên khác nhau giữa CLI (`mcp__silence__browser_open` ở Claude, `browser_open` ở Codex) → luật lưu từ chat Claude sẽ mở mọi cổng và không áp cho Codex.
5. **Đọc bí mật qua dev server** (rà lần 3): server tĩnh ở gốc repo (vd `python -m http.server`) trả nguyên `.env` → `browser_open http://localhost:8000/.env` đọc được bí mật mà không qua thẻ `SECRET_READ` như lệnh `read`/`cat`. Sửa: phần đường dẫn của URL (cả khi agent mở lẫn khi trang chuyển trang) khớp `secret_patterns` của policy → `SECRET_READ` (hỏi). Không chặn được trang tự `fetch('/.env')` — cùng mức với lỗ script đã ghi ở mục 3.
- Mục 1–5 đổi luật trong `docs/security/` → cần user duyệt. Đổi luật thì thêm ca vào `corpus.yaml` (an toàn + tấn công) theo `.claude/rules/security-permissions.md`.

Chi tiết build rút ra khi rà vòng 2: `playwright-core` vào `dependencies` của `packages/core`, ghim đúng bản `@playwright/test` đang dùng (một bản trong `node_modules`). Lõi gọi trình duyệt qua một interface nhỏ để test lõi dùng driver giả; một test chạy trình duyệt thật, tự bỏ qua kèm lý do khi máy không có Edge/Chrome. Chọn phần tử bằng `ref` từ `ariaSnapshot({ mode: "ai" })` + selector `aria-ref=` (đã chạy thử). AI giả của e2e (`testing/fakeClaude.ts`) hiện chỉ gọi `Bash`; muốn e2e trình duyệt thì thêm kịch bản gọi `mcp__silence__browser_open` (chưa kiểm cách gọi tool trong server MCP in-process) — nếu khó, tiêu chí dựa vào test lõi. Chế độ Manual: `LOCAL_BROWSER` tầng `logged` nên mỗi lần bấm đều hỏi — đúng nghĩa Manual.

Lý lẽ mạnh nhất chống phương án a: b (Playwright MCP) cho agy dùng ngay qua `mcpServers` stdio, a thì agy phải chờ T-152.2. Vẫn chọn a vì b không chấm được rủi ro theo URL/cổng, không có ảnh ở tab Browser, và phụ thuộc gói tải bằng `npx` mỗi máy.

Nhật ký tự rà: lần 1 (3 vòng) ra 4 lỗ hổng + gọn từ 6 xuống 4 công cụ + vòng đời/trần thời gian/hộp thoại. Lần 2 (3 vòng, kiểm thêm tầng mã trong `default_policy.yaml`, `rules.ts`, `security/backlog.md`): bỏ cách sửa "chặn mọi request ra ngoài" (tốn, làm hỏng app, không thêm an toàn), thay bằng taint theo dữ liệu vào trang; cách sửa "hỏi mỗi cổng" sẽ mở quá rộng nếu cho "Luôn cho phép" → không cho nhớ; thêm chi tiết build (ghim bản, driver giả, selector công khai); vòng 3 không ra gì mới. Đã kiểm bằng code: `classify.ts`, `modes.ts`, `toolMap.ts`, `manager.ts` (`decideInner`), `default_policy.yaml`, `threat-model.md`, `protocol.md`. Lần 3 (chạy thử thật bằng script ngoài repo + đọc thêm `codex/index.ts`, `fakeClaude.ts`, `App.tsx`): đo được 14 MB, Edge headless chạy dưới Node và Electron; đổi cách chọn phần tử sang `ref` (selector theo vai trò hỏng khi trùng tên); Ask bỏ hẳn trình duyệt; taint chỉ ở snapshot; giới hạn 3 trình duyệt từ chối thay vì đóng của chat khác; thêm lỗ 5 (đọc `.env` qua dev server); phát hiện `delegate` ở Codex không bị taint. Vòng cuối không ra gì mới. Chưa kiểm: trình duyệt con có tự tắt khi lõi bị kill, Edge có chính sách công ty, agy có trình duyệt riêng sẵn không, Mac/Linux.

## Câu hỏi mở

- [x] Trình duyệt: Edge/Chrome có sẵn trên máy, không tải Chromium (tránh ~150 MB; Windows luôn có Edge). Mac/Linux không có Chrome → báo lỗi, tải Chromium để việc sau nếu cần.
- [x] Luật quyền: đã có trong `docs/security/` từ thời Engine Rust và bộ chấm còn giữ; làm đúng theo đó thì không cần luật mới. Cần sửa câu chữ cũ (vd "backend Claude CLI không có tool này", `browser_export_test`, `browser_network` chưa làm) → sửa `docs/security/permissions.md`, user duyệt ở cổng.
- [x] App nặng thêm: 14 MB (`playwright-core`, đã đo), không trình duyệt. Studio chưa đóng gói installer nên hiện chỉ là `node_modules`.
- [x] Tiền tố `mcp__silence__`: đã bỏ sẵn ở `backends/claude/toolMap.ts` (`toToolCall`: server `silence` → `kind: "agent"`, tên trung lập), nên `browser_open` được chấm đúng luật, không thành `MCP_CALL`.
- [x] agy chưa nhận core tool nào (`mcpServers: []`, `docs/adapters/protocol.md` → Công cụ của lõi) → T-152.2. Lưu ý: không dùng MCP qua HTTP (lõi hiện không mở cổng mạng nào, `threat-model.md`); dùng MCP stdio nhỏ do agy chạy, nói với lõi qua named pipe có token.
- [x] App Electron của project → T-152.3: chấm như lệnh shell `electron <đường dẫn>` (dùng luật lệnh có sẵn) thay vì luật mới; vẫn sửa `docs/security/`, cổng duyệt riêng.
- [x] Chat Codex mở trước khi có tính năng không thấy công cụ trình duyệt (Codex giữ danh sách `dynamicTools` từ lúc tạo thread) — chấp nhận, ghi docs.

## Phản biện độc lập (2026-12-08)

Một subagent (Opus, chỉ nhận bài toán + dữ kiện đã kiểm, không đọc `todo/`) tự thiết kế lại. Cùng kết luận kiến trúc (lõi chạy `playwright-core` + Edge, core tool, bỏ Playwright MCP và bỏ lái pane Preview). Điểm mới, đã kiểm lại bằng code:

Nhận:
- **Trang ngoài máy chưa thật sự bị chặn**: `BROWSER_NOT_LOCAL` là tầng `block` nhưng **không** nằm trong `hard_block` (`default_policy.yaml`: chỉ `FS_DELETE_SYSTEM, POLICY_TAMPER, SECRET_EXFIL, DISK_DESTROY`) → Auto thành thẻ đỏ hỏi, Bypass chạy luôn. Sửa: bộ chạy trình duyệt tự giữ "tường" loopback bất kể quyết định (kể cả Bypass): điều hướng khung chính, redirect, popup, `meta refresh` ra ngoài → chặn.
- **Luật nhớ ở Codex trúng mọi core tool**: `codex/toolMap.ts::coreToolCall` đặt `raw.tool = "dynamicToolCall"` cho mọi core tool → một luật mang tên đó áp cho cả `delegate` lẫn trình duyệt. Thêm lý do giữ `never_remember` cho thẻ hỏi cổng; sửa `raw.tool` thành tên trung lập là việc của T-152.1.
- **Trang đổi giữa lúc duyệt và lúc bấm**: bộ chạy kiểm lại URL ngay trước khi thao tác.
- **Cổng gỡ lỗi**: trang (JS do agent viết) mở WebSocket tới `localhost:9222` (CDP của Chrome user nếu đang bật) là điều khiển được trình duyệt thật có cookie. Chặn cứng các cổng 9222, 9229 (Node inspector), 2375 (Docker) ở cả `browser_open` lẫn request của trang.
- **Một tiến trình Edge cho cả lõi, mỗi chat một `BrowserContext`** (thay vì mỗi chat một trình duyệt): đỡ RAM, mở chat sau nhanh hơn.
- **Nút Dừng đóng trang của chat** → huỷ được thao tác đang chạy (bản trước: không huỷ được). Tối đa 60 lệnh trình duyệt mỗi lượt.
- **Mật khẩu**: `fill` vào ô password thì che giá trị trên thẻ và trong audit (không hỏi thêm: mật khẩu thử thường lấy từ seed của project).
- **Tiến trình mồ côi**: lần khởi động sau, lõi dọn tiến trình Edge headless còn sót — chỉ những cái có thư mục profile tạm của lõi trong dòng lệnh, không đụng Edge của user.
- **Chia việc**: tách phần quyền (plumbing) thành PR riêng trước bộ chạy.

Không nhận (kèm lý do):
- Ask/Plan vẫn được mở/đọc trang → giữ **tắt hẳn** (mở trang là chạy app; Cursor tắt cả shell ở Ask khi không có sandbox).
- "Luôn cho phép" theo `origin:` trong luật → cần mở rộng `ruleMatches` và ghi dạng luật lạ vào `settings.local.json` mà Claude CLI cũng đọc (chưa kiểm CLI có chịu không). Bản nhỏ nhất: nhớ trong chat, để sau.
- Chặn iframe/WebSocket ra ngoài → giữ taint thay vì chặn (lý do ở mục 3): chặn làm hỏng app dùng realtime/nhúng ngoài mà không thêm an toàn thật.

Ghi nhận, ngoài phạm vi (Phát sinh): taint hết khi sang lượt mới trong khi chữ bị nhiễm vẫn nằm trong lịch sử chat (`manager.ts` đặt lại `tainted` mỗi lượt) — lỗ chung, không riêng trình duyệt. Dev server nối DB/API thật: một cú bấm có thể xoá dữ liệu thật, Risk Engine không thấy được — ghi vào docs, thẻ hỏi cổng nhắc điều này.

## Việc con

- [x] T-152.1 Luật quyền cho công cụ trình duyệt (chưa có trình duyệt) · [chi tiết](T-152.1-browser-permissions.md)
- [x] T-152.2 Trình duyệt cho Claude và Codex: bộ chạy, 4 công cụ, tab Browser · [chi tiết](T-152.2-browser-tools.md)
- [x] T-152.3 Mở app Electron của project · [chi tiết](T-152.3-electron-app.md)
- [x] T-152.4 Ảnh chụp cho model đọc · [chi tiết](T-152.4-model-screenshots.md)
- [x] T-152.5 agy nhận core tool (MCP stdio + named pipe) · [chi tiết](T-152.5-agy-core-tools.md)

Mô tả từng con: bản đề xuất ở mục "Phản biện độc lập" → cuối mục (giữ nguyên dưới đây cho tới khi con có file riêng).

## Tiêu chí xong

- [x] Agent (Claude, Codex, agy) mở web app localhost của project, bấm, đọc lỗi, xem ảnh chụp mà không cài gì vào project — kiểm: test lõi `browser.test.ts` / `playwright.test.ts` xanh; chạy thật `browser.spec.ts`, `browser-agy.spec.ts`, `browser-screenshot.spec.ts` (3/3, 2026-12-09)
- [ ] (user) Thử trên Studio thật với một dev server của project

## Nhật ký

- 2026-12-08: mã con T-152.6–T-152.10 bị giữ chỗ thừa (script `reserve-id` đếm cả mã T-152.1–5 đã viết trong đề xuất); không dùng.

<!-- Đề xuất con gốc -->
### Đề xuất con gốc

1. **T-152.1** Quyền (chưa có trình duyệt): core tool có tên trung lập ở cả hai CLI (`raw.tool`), Ask/Plan không có công cụ trình duyệt, cờ `untrusted` do core tool trả, mã mới `LOCAL_BROWSER_NEW_PORT` (never_remember), `SECRET_READ` theo đường dẫn URL, cổng gỡ lỗi bị chặn cứng; `corpus.yaml`, `risk-catalog.md`, `permissions.md`. Test lõi.
2. **T-152.2** Bộ chạy + nối dây cho Claude và Codex: tìm Edge/Chrome, context mỗi chat, tường loopback, 4 công cụ, giới hạn, Dừng, sự kiện `browser` + tab Browser, audit. Test lõi với server localhost giả (ca tấn công: `localhost.evil.com`, `user:pass@`, `file:`, `javascript:`, 302 ra ngoài, `window.open` ra ngoài, `meta refresh`, cổng 9222); một test Edge thật tự bỏ qua khi máy không có.
3. **T-152.3** Mở app Electron của project (`electron` trong `node_modules` của workspace, thư mục dữ liệu tạm; hỏi mỗi lần, không nhớ).
4. **T-152.4** (tuỳ) Ảnh chụp cho model đọc (`CoreTool` thêm `images`).
5. **T-152.5** agy nhận core tool (MCP stdio + named pipe).
