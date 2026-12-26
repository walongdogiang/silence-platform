// Test cho scripts/check-docs-meta.mjs. Chạy: node --test scripts/check-docs-meta.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { isMapped, missingFromCodemap } from "./check-docs-meta.mjs";

test("codemap: file mới chưa được nhắc thì báo, nhắc rồi thì thôi", () => {
  const files = ["packages/core/src/stopAll.ts", "apps/studio/src/remote/Computer.tsx"];
  assert.deepEqual(missingFromCodemap("| Dừng | `packages/core/src/stopAll.ts` |", files), ["apps/studio/src/remote/Computer.tsx"]);
  assert.deepEqual(missingFromCodemap("| Dừng | `core/src/stopAll.ts`, `remote/Computer.tsx` (`Computer`) |", files), []);
});

test("codemap: chữ thường trong câu, hay tên dài hơn, không tính là nhắc tên", () => {
  const files = ["packages/core/src/sessions/waiting.ts"];
  assert.deepEqual(missingFromCodemap("the waiting.ts file; `waiting`; `onwaiting.ts`", files), files);
  assert.deepEqual(missingFromCodemap("`sessions/waiting.ts::hold`", files), []);
});

test("codemap: tên có chữ hoa được bỏ đuôi", () => {
  assert.deepEqual(missingFromCodemap("(`JobsPage`, `JobDiff`)", ["jobs/JobDiff.tsx"]), []);
});

test("codemap: index.ts phải kèm thư mục", () => {
  const files = ["backends/codex/index.ts", "backends/new/index.ts"];
  assert.deepEqual(missingFromCodemap("`backends/codex/index.ts`", files), ["backends/new/index.ts"]);
});

test("codemap: đọc đúng sau đoạn code có dấu backtick bên trong", () => {
  assert.deepEqual(missingFromCodemap("(`` !`lệnh` `` trong skill) | `repoConfig/review.ts` |", ["repoConfig/review.ts"]), []);
});

test("codemap: bỏ qua test, testkit và khai báo kiểu", () => {
  assert.deepEqual(["a.ts", "a.tsx", "a.test.ts", "a.testkit.ts", "a.d.ts", "a.css"].filter(isMapped), ["a.ts", "a.tsx"]);
});
