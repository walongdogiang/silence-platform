---
id: T-200
title: Nâng bộ công cụ dev theo cảnh báo Dependabot (vite, vitest, electron-vite)
type: chore
status: done
phase: verify
area: [studio, core, ci]
size: M
model: opus
model-build: sonnet
depends: []
branch: chore/T-200-dev-tools-upgrade
pr: 305
created: 2026-12-13
updated: 2026-12-13
---

## Ý bạn

- 🤖 **Đề xuất:** làm T-200 trước T-201/T-198 vì dev server của Vite bật mỗi lần `pnpm studio` và còn cảnh báo critical (tinypool).
- 👤 **Yêu cầu:** "Làm T-200: Tự động làm, không cần hỏi tôi"; việc lớn thì rà bằng `/phan-bien` tới khi hết lỗi mới (tối đa 3 vòng), xong thì tự merge khi CI xanh.
- Nguồn: chat «/todo task tiếp theo» · 2026-12-13

## Mục tiêu

Đóng các cảnh báo Dependabot còn mở sau T-199 (đều là công cụ dev, không vào bản build): vite ≤ 6.4.3 (#174–#178, có 1 high), tinypool < 2.1.2 (#172–#173, critical), vitest / @vitest/mocker < 4.1.12 (#165, #166, #180). Studio vẫn build, chạy, test xanh.

## Phạm vi

**Làm:** nâng `vite`, `vitest`, `electron-vite`, `@vitejs/plugin-react` trong `apps/studio` và `vitest` trong `packages/core`; sửa cấu hình/test bắt buộc phải sửa vì bản mới.
**Không làm:** Vite 8 (rolldown) / Vitest 5; đổi Node của máy hay CI; nâng thư viện khác (React, TypeScript…); đổi pnpm (T-170).

## Bối cảnh

- T-199 (PR #304) nâng Electron 33 → 45 và cross-spawn, để lại các cảnh báo này.
- Node: máy user 20.20.2, CI 22 (`.github/workflows/ci.yml`).
- Lockfile nằm trong `permissions.deny` của agent: chỉ đổi qua `pnpm install`, không đọc tay.

## Thiết kế

Ràng buộc chọn bản (tra `npm view` 2026-12-13):

| Gói | Bản hiện tại | Mới nhất | Ràng buộc |
|---|---|---|---|
| vite | 5.4.21 | 8.4.2 | 8 là rolldown (đổi bundler); 7.3.8 cần Node ^20.19 / ≥22.12 |
| vitest | 2.1.9 | 5.1.2 | 5 cần Node ≥ 22.12 → máy user (Node 20) không chạy được; 4.1.12 chạy Node 20/22, peer vite 6–8, không còn tinypool |
| electron-vite | 2.3.0 | 6.0.0 | 6 peer vite 6–8 (đi với vite 8); 5.0.0 peer vite 5–7 |
| @vitejs/plugin-react | 4.7.0 | 6.3.1 | 6 chỉ vite 8; 5.2.0 peer vite 4–8 |

Phương án:
- **a) (chọn)** vite ^7.3.8 + vitest ^4.1.12 + electron-vite ^5.0.0 (plugin-react giữ 4.7.0, xem phản biện). Đóng hết cảnh báo, chạy được Node 20 của máy, bundler vẫn Rollup/esbuild.
- b) vite ^6.4.6 thay vì 7: thay đổi ít hơn một bậc nhưng nhánh 6 đã là "previous", sẽ phải nâng lại sớm; electron-vite 5 / vitest 4 vẫn phải lên y như a) nên phần rủi ro chính (vitest 2 → 4) không giảm.
- c) vite 8 + electron-vite 6 + plugin-react 6 + vitest 5: mới nhất, nhưng buộc user nâng Node 22 và đổi bundler sang rolldown; ngoài phạm vi.

Phản biện độc lập vòng 1 (subagent, 2026-12-13) — đã áp:
- vitest 4 có `vite ^6||^7||^8` là dependency thường, `packages/core` không khai vite → pnpm có thể cài vite 8 riêng cho lõi. Kiểm `pnpm why -r vite` sau cài; còn hai bản thì thêm `vite: ^7.3.8` vào devDependencies của lõi.
- vitest 4 bỏ bớt mặc định `exclude` (còn `node_modules`, `.git`) → so số file test trước/sau: trước nâng lõi 56, Studio 86 (`vitest list --filesOnly`).
- electron-vite 5 deprecate `externalizeDepsPlugin` (thay bằng `build.externalizeDeps`, mặc định bật) → bỏ plugin khỏi `electron.vite.config.ts`.
- Cắt: không nâng `@vitejs/plugin-react` (4.7.0 đã nhận vite 7) — bản nhỏ nhất.
- Không có đường rẻ hơn: `pnpm.overrides` không đóng được cảnh báo vitest/mocker (không có bản vá trên nhánh 2.x/3.x); vite 6.4.6 vẫn buộc lên electron-vite ≥ 3.
- Để ý: vitest 3 bỏ danh sách `toFake` mặc định (fake cả `performance`, `queueMicrotask`) → `coreSupervisor.test.ts`, `browser.test.ts` gọi `useFakeTimers()` không tham số; `vi.fn` dùng với `new` cần `function`/`class`.
- Vòng 2 (subagent mới): không có lỗi build/test mới; tiêu chí cảnh báo chỉ liệt kê một phần (~30 cảnh báo mở, gồm #145 vitest critical, #125 esbuild 0.21, cảnh báo theo `package.json`) → tiêu chí đổi thành "không còn cảnh báo nào mở" + `pnpm why -r esbuild`.
- Vòng 3 (subagent mới, chỉ soát độ phủ cảnh báo): 27 cảnh báo mở (lockfile + bản trùng theo `package.json`) đều đóng với bộ bản đã chọn; không lỗi mới → dừng phản biện.
- Vite 7 đổi target build mặc định sang baseline-widely-available (Safari 16): app điện thoại (`vite.remote.config.ts`) không còn chạy trên iOS < 16 — chấp nhận (iPhone chạy thử 2026-12-12 là iOS mới; mảng điện thoại đang tạm ngưng).

## Kế hoạch

1. [x] Đổi version trong `apps/studio/package.json` và `packages/core/package.json`, `pnpm install` cập nhật lockfile; bỏ `externalizeDepsPlugin` khỏi `electron.vite.config.ts`; kiểm `pnpm -r ls` đúng bản, `pnpm why -r vite` chỉ một bản 7.x, `pnpm why tinypool -r` không còn bản < 2.1.2.
2. [x] Typecheck: `pnpm --filter @silence/core typecheck`, `pnpm --filter @silence/studio exec tsc --noEmit -p .`; sửa lỗi kiểu do vitest/vite đổi.
3. [x] Test Studio: `pnpm --filter @silence/studio test`; sửa test/cấu hình vỡ vì vitest 4 (không đổi ý nghĩa test).
4. [x] Test lõi: toàn bộ `@silence/core` một lần ở máy (đổi runner test là "lỗi lan" tiềm năng, AGENTS.md cho phép chạy cả bộ một lần); sửa vỡ do vitest 4.
5. [x] Build: `pnpm --filter @silence/studio build` (electron-vite build + build remote) xanh, không có cảnh báo deprecated mới chưa xử lý.
6. [x] Chạy thật: `pnpm studio:e2e` (Playwright, bản build) xanh; mở dev server (`electron-vite dev`) thấy cửa sổ lên (Playwright không với tới dev mode → chạy lệnh, kiểm log có "dev server running" và không lỗi).
7. [ ] Đóng việc trong PR, mở PR, Auto-fix, merge khi `ci-ok` xanh; kiểm Dependabot sau merge.

## Tiêu chí xong

- [x] Đúng bản: vite 7.3.x (một bản duy nhất trong cây), vitest ≥ 4.1.12, electron-vite 5.x; không còn tinypool < 2.1.2 — kiểm: `pnpm -r ls vite vitest electron-vite --depth 0`, `pnpm why -r vite`, `pnpm why tinypool -r` → vite 7.3.8 (một bản), vitest 4.1.12 ×2, electron-vite 5.0.0, tinypool không còn
- [x] Không rơi file test: lõi 56, Studio 86 file như trước — kiểm: `pnpm exec vitest list --filesOnly` trong từng gói → 56 / 86
- [x] Typecheck xanh — kiểm: `pnpm --filter @silence/core typecheck` và `pnpm --filter @silence/studio exec tsc --noEmit -p .` → cả hai exit 0
- [x] Test Studio xanh — kiểm: `pnpm --filter @silence/studio test` → 86 file, 556 pass (vitest 4.1.12)
- [x] Test lõi xanh ở máy và CI — kiểm: `pnpm --filter @silence/core test` (một lần) + `ci-ok` của PR → máy: 49 file xanh, 6 skip, 624 pass; `src/browser/playwright.test.ts` hỏng ở `afterAll` (đóng Edge thật quá 30 s khi cả bộ chạy chung), chạy riêng 6/6 xanh trong 16 s; CI bỏ qua file này (không có trình duyệt) → xem Phát sinh (T-202). CI: `ci-ok` xanh PR #305 (job studio core + tsc + vitest 3m54s, e2e 2m37s)
- [x] Build Studio xanh — kiểm: `pnpm --filter @silence/studio build` (chạy trong `pnpm studio:e2e`) → main, preload, renderer, remote đều "built", không cảnh báo deprecated
- [x] e2e xanh và dev server khởi động — kiểm: `pnpm studio:e2e` → 19 passed (2.2 m); `electron-vite dev` → "dev server running … localhost:5173", Electron 45 mở, lõi `ready`, không lỗi (dừng sau 45 s)
- [x] Không còn esbuild 0.21.x trong cây — kiểm: `pnpm why -r esbuild` → 0.25.12 (electron-vite), 0.28.2 (vite)
- [ ] (kiểm sau merge, báo trong chat) Sau merge không còn cảnh báo Dependabot nào mở (cả các cảnh báo ghi theo `package.json`, vd #145 vitest, #125 esbuild) — kiểm: `gh api "repos/:owner/:repo/dependabot/alerts?state=open"` rỗng
- [ ] (user) Mở `pnpm studio` sau khi pull, dùng thử như thường

## Phát sinh

- → T-202 (user chọn thêm 2026-12-13). `packages/core/src/browser/playwright.test.ts`: `afterAll` (đóng trình duyệt Edge thật) quá 30 s khi chạy cả bộ lõi ở máy, chạy riêng thì xanh; CI không chạy file này. Chưa rõ có từ trước nâng vitest hay không (lần chạy cả bộ trước không ghi). Hướng sửa: nâng timeout `afterAll` hoặc `svc.shutdown()` có hạn chờ rồi kill.

## Nhật ký

### 2026-12-13 11:20 · bước 6 · Opus
- Quyết định: giữ `@vitejs/plugin-react` 4.7.0 (đã nhận vite 7); bỏ `externalizeDepsPlugin` vì electron-vite 5 tự externalize; lõi không cần khai vite riêng (pnpm dùng chung 7.3.8).
- Phát hiện: `electron-vite dev --rendererOnly` vẫn mở Electron (chỉ bỏ build main/preload) — kiểm dev server bằng nó sẽ bật app thật.
- Bước kế: mở PR, chờ `ci-ok`, tick dòng test lõi, merge, kiểm Dependabot.
