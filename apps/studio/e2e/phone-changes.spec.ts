// What an AI changed, on the phone (T-327.7): a change of a file that waits for a yes, what a turn did, what is worth a look, and the steps.
import { execFileSync } from "node:child_process";
import { appendFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { Page } from "@playwright/test";
import { expect, openNewChat, test } from "./fixtures";
import { camera, type Json, looks, openPhone, refused, rpc, withPhoneStudio } from "./phoneApp";

const PORT = 47699;
/** A turn is over only after its snapshots. */
const TURN = { timeout: 90_000 };
const patchOf = (rows: string[]) => {
  const [olds, news] = [rows.filter((r) => r[0] !== "+").length, rows.filter((r) => r[0] !== "-").length];
  return `diff --git a/file b/file\n@@ -${olds ? 1 : 0},${olds} +${news ? 1 : 0},${news} @@\n${rows.join("\n")}\n`;
};
const change = (rows: string[], kind = "modified") => ({ kind, added: rows.filter((r) => r[0] === "+").length, removed: rows.filter((r) => r[0] === "-").length, patch: patchOf(rows) });
const LONG = Array.from({ length: 40 }, (_, i) => `+export const line${i + 1} = ${i + 1};`);
const tall = async (page: Page, css: string) => {
  for (const b of await page.locator(css).all()) if (await b.isVisible()) expect((await b.boundingBox())!.height, `${css} ${await b.textContent()}`).toBeGreaterThanOrEqual(43.9);
};

test("with the real core: a change is allowed where it is shown, and a turn's changes open in their place", async ({}, info) => {
  test.setTimeout(400_000);
  await withPhoneStudio(PORT, async (studio) => {
    const { win, repo } = studio;
    await openNewChat(win);
    await rpc(win, "phone.set", { allow: repo, approve: true });
    const { page, calls } = await openPhone(studio, PORT);
    const shot = camera(page, info);
    await page.locator(".line .go").first().click();
    const session = () => calls.find((c) => c.method === "session.create")?.params.reopen_session_id;
    await expect.poll(session).toBeTruthy();
    await rpc(win, "session.set_permission", { session_id: session(), permission: "manual" });
    const say = async (text: string) => {
      await page.getByPlaceholder("Message").fill(text);
      await page.getByRole("button", { name: "Send", exact: true }).click();
    };
    const card = page.getByRole("region", { name: "Waiting for approval" });

    await say("edit-files");
    await expect(card).toContainText("README.md", TURN);
    await expect(card.locator(".diff-row.del .code")).toHaveText("# e2e");
    await expect(card.locator(".diff-row.add .code")).toHaveText("# edited");
    await shot("real-card");
    await card.getByRole("button", { name: "Allow", exact: true }).click();
    await expect(card).toContainText("New file", TURN);
    await expect(card.locator(".diff-row.add .code")).toHaveText("note");
    expect(calls.filter((c) => c.method === "session.permission").map((c) => c.params.shown)).toEqual([true]);
    await card.getByRole("button", { name: "Deny" }).click();
    await expect(page.getByText("Fake reply: README.md edited, new-note.md not created.")).toBeVisible(TURN);

    // The fake AI writes nothing itself: the files change while its turn runs.
    // The picture of the folder at the start of a turn is taken while the AI begins: what is written before it counts as there already.
    const starts = () => execFileSync("git", ["for-each-ref", "--format=%(refname)", "refs/silence/snap"], { cwd: repo, encoding: "utf8" }).split("\n").filter((r) => /\/\d+$/.test(r)).length;
    const before = starts();
    await say("slow");
    await expect(page.getByRole("button", { name: "Stop", exact: true })).toBeVisible();
    await expect(page.getByText("Running a slow command.")).toBeVisible(TURN);
    await expect.poll(starts, TURN).toBeGreaterThan(before);
    // It moved to a worktree of its own when the AI began to change files.
    const { folder } = await rpc<{ folder: string }>(win, "session.folder", { session_id: session() });
    appendFileSync(path.join(folder, "README.md"), "password = \"hunter2hunter2\"\nmore\n");
    writeFileSync(path.join(folder, "package.json"), "{}\n");
    await page.getByRole("button", { name: "Stop", exact: true }).click();
    const edits = page.locator(".edits").last();
    await expect(edits.locator("summary")).toContainText("Edited 2 files +3 −0", TURN);
    await expect(page.getByText("Worth a look: 1 package file")).toBeVisible();
    await edits.locator("summary").click();
    await edits.getByRole("button", { name: /README\.md/ }).click();
    await expect(edits.locator(".diff-row.add .code")).toHaveText(["[REDACTED]", "more"]);
    await expect(edits.getByText("Something here looks like a password or key and is hidden.")).toBeVisible();
    await shot("real-edits");
  });
});

for (const lang of ["en", "vi"] as const) {
  const say = (en: string, vi: string) => (lang === "en" ? en : vi);
  test(`every state of a change that waits, of what a turn did and of its steps, in ${lang}`, async ({}, info) => {
    test.setTimeout(300_000);
    await withPhoneStudio(PORT, async (studio) => {
      const step = (id: string, file: string, over: Json = {}) => ({ type: "permission", request_id: id, name: "Edit", input: { path: `C:/x/${file}` }, edit_path: file, reason: "Sửa file", risk: { level: "caution" }, ...over });
      const short = change([" export function login() {", "-  return old();", "+  // a comment that is long enough to go over the edge of the phone and has to be on the next line", "+  return next();", " }"]);
      const all = [
        step("short", "src/login.ts", { change: short }),
        step("long", "src/lines.ts", { change: change(LONG, "added") }),
        step("gone", "src/old.ts", { change: change(["-export {};"], "deleted") }),
        step("runs", "scripts/release.mjs", { computer: "runs", change: change(LONG, "added") }),
        step("secret", "src/config.ts", { computer: "secret", change: change(["-a", '+password = "[REDACTED]"']) }),
        step("too-long", "src/data.ts", { computer: "long", change: { kind: "added", added: 900, removed: 0 } }),
        step("hidden", "src/odd.ts", { computer: "hidden", change: change(["-a", "+a\u202eb"]) }),
        step("unknown", "src/page.ts", { computer: "edit" }),
        // What the core counted is not what is there.
        step("broken", "src/broken.ts", { change: { ...short, added: 9 } }),
      ];
      let cards: Json[] = [];
      let refuse = "";
      let states: Json = { session_id: "a", state: "running", steps: { current: 2, total: 5, text: say("Write the tests for the login page", "Viết test cho trang đăng nhập") } };
      const steps = { current: 2, steps: say("Read the code|Change the login|Write the tests for the login page|Run them|Open a pull request", "Đọc mã|Sửa đăng nhập|Viết test cho trang đăng nhập|Chạy test|Mở pull request").split("|"), intro: say("I fix the login, test it and open the pull request.", "Tôi sửa đăng nhập, test lại rồi mở pull request."), work: [{ ms: 360_000 }, { ms: 240_000 }, { ms: 60_000, since: Date.now() }, null, null] };
      let running = true;
      const files = [
        { path: "src/login.ts", change: "modified", added: 2, removed: 1 },
        { path: "src/lines.ts", change: "added", added: 40, removed: 0 },
        { path: "src/login.test.ts", change: "modified", added: 0, removed: 3, why: "tests" },
        { path: "scripts/release.mjs", change: "added", added: 40, removed: 0, why: "runs" },
        { path: "src/old.ts", change: "deleted", added: 0, removed: 1, why: "deleted" },
        { path: ".env", change: "modified", added: 1, removed: 0, why: "runs" },
      ];
      const records = () => [
        { type: "user", turn: 1, text: say("Fix the login", "Sửa đăng nhập") },
        { type: "assistant", turn: 1, text: say("The login works again.", "Đăng nhập chạy lại rồi.") },
        ...(running ? [] : [{ type: "turn_files", turn: 1, total: 6, added: 83, removed: 5, look: { runs: 2, tests: 1, deleted: 1 }, files }]),
        { type: "turn_end", turn: 1 },
        // A turn of a version that did not count lines.
        ...(running ? [] : [{ type: "user", turn: 2, text: "ok" }, { type: "turn_files", turn: 2, total: 1, files: [{ path: "a.md", change: "modified" }] }, { type: "turn_end", turn: 2 }]),
      ];
      const diffs: Json[] = [{ diff: short.patch }, { diff: patchOf(LONG) }, { diff: patchOf(["-a", "-b", "-c"]), masked: true }, { diff: patchOf(LONG) }, { gone: true }, { secret_file: true }];
      const { page, calls } = await openPhone(studio, PORT, {
        lang,
        answers: {
          "core.info": { version: "0", chats: true, approve: true },
          "session.list": { sessions: [{ session_id: "a", title: say("Fix the login redirect", "Sửa chuyển trang đăng nhập"), workspace: "shop", live: true, archived: false, updated_at: new Date().toISOString(), prs: [] }], external: [] },
          "session.states": () => ({ chats: [cards.length ? { session_id: "a", state: "needs_you" } : states], cards: cards.map((event) => ({ session_id: "a", event })) }),
          "job.list": { jobs: [] },
          "session.create": { session_id: "a", reopened: true },
          "session.history": () => ({ records: records(), running, questions: [], permissions: cards, ...(running ? { steps } : {}) }),
          "session.turn_diff": (p: Json) => (p.turn === 2 ? { diff: patchOf(["-x", "+y"]) } : diffs[p.index as number]),
          "session.permission": (p: Json) => {
            if (refuse) return refused(refuse);
            cards = cards.filter((c) => c.request_id !== p.request_id);
            return { ok: true };
          },
        },
      });
      const look = looks(page, camera(page, info));
      const again = () => page.evaluate(() => void document.dispatchEvent(new Event("visibilitychange")));
      const [allow, deny, back] = [say("Allow", "Cho phép"), say("Deny", "Từ chối"), say("Back", "Quay lại")];
      const named = (name: string) => page.getByRole("button", { name, exact: true });

      // The steps: in the row of the chat, and in it one line that opens.
      await expect(page.locator(".line .go")).toContainText(say("Working · 3/5 · Write the tests", "Đang làm · 3/5 · Viết test"));
      await look("steps-home");
      await page.locator(".line .go").click();
      const plan = page.locator(".plan");
      await expect(plan.locator("summary")).toHaveText(`3/5 · ${steps.steps[2]}`);
      await tall(page, ".plan summary");
      await plan.locator("summary").click();
      await expect(plan.locator("li .name")).toHaveText(steps.steps);
      await expect(plan.locator("li .time")).toHaveText(["6m", "4m", "1m"]);
      await expect(plan.locator(".intro")).toHaveText(steps.intro);
      await expect(plan.locator("li.done")).toHaveCount(2);
      await look("steps-open");

      // One card after the other. Allow only where all of it was on the screen.
      for (const c of all) {
        cards = [c];
        await again();
        const card = page.locator(".card.ask");
        await expect(card.locator(".what")).toHaveText(c.edit_path as string);
        const buttons = card.locator(".actions button");
        const id = c.request_id as string;
        if (id === "short" || id === "gone") await expect(buttons).toHaveText([allow, deny]);
        else if (id === "long") await expect(buttons).toHaveText([say("See all to allow", "Xem hết để cho phép"), deny]);
        else if (id === "runs") await expect(buttons).toHaveText([say("Full screen", "Toàn màn hình"), deny]);
        else await expect(buttons).toHaveText([deny]);
        await expect(card.locator(".diff-row")).toHaveCount({ short: 5, long: 14, gone: 1, runs: 14, secret: 2, hidden: 2 }[id] ?? 0);
        await tall(page, ".card .actions button");
        await look(`card-${id}`);
      }

      // A long one: the rest and then the buttons, at the end of it.
      cards = [all[1]!];
      await again();
      await named(say("See all to allow", "Xem hết để cho phép")).click();
      const full = page.getByRole("dialog");
      await expect(full.locator(".diff-row")).toHaveCount(40);
      await expect(named(allow), "past the last line").not.toBeInViewport();
      await look("full");
      await full.getByRole("button", { name: back }).click();
      await expect(full).toHaveCount(0);
      await named(say("See all to allow", "Xem hết để cho phép")).click();
      await named(allow).scrollIntoViewIfNeeded();
      await look("full-end");
      await tall(page, ".full button");
      refuse = "app_old";
      await named(allow).click();
      await expect(full.getByRole("alert")).toContainText(say("This app is an old version.", "App này đang là bản cũ."));
      refuse = "";
      await named(allow).click();
      await expect(page.locator(".card.ask")).toHaveCount(0);
      await expect(full).toHaveCount(0);
      expect(calls.filter((c) => c.method === "session.permission").at(-1)!.params).toEqual({ session_id: "a", request_id: "long", decision: "allow_once", shown: true });

      // The turn is over: one line, what is worth a look above it, and no code until it is wanted.
      running = false;
      states = { session_id: "a", state: "idle" };
      await again();
      const edits = page.locator(".edits").first();
      await expect(edits.locator("summary")).toContainText(say("Edited 6 files +83 −5", "Đã sửa 6 file +83 −5"));
      await expect(page.locator(".look")).toHaveText(say("Worth a look: 2 files that run by themselves · 1 test changed or removed · 1 file deleted", "Nên xem: 2 file tự chạy · 1 test bị sửa hoặc bỏ · 1 file bị xoá"));
      await expect(page.locator(".diff-row:visible")).toHaveCount(0);
      await expect(plan).toHaveCount(0);
      await look("edits");
      await edits.locator("summary").click();
      await expect(edits.locator(".file .path")).toContainText(["src/login.test.ts", "scripts/release.mjs", "src/old.ts", ".env", "src/login.ts", "src/lines.ts"]);
      await tall(page, ".edits summary, .file > button");
      for (const f of await edits.locator(".file > button").all()) await f.click();
      await expect(edits.getByText(say("not kept any more", "Không còn giữ"))).toBeVisible();
      await expect(edits.getByText(say("Files of this name often hold passwords", "File tên này thường chứa mật khẩu"))).toBeVisible();
      await expect(edits.locator(".diff-row")).toHaveCount(3 + 14 + 5 + 14);
      expect(calls.filter((c) => c.method === "session.turn_diff").map((c) => c.params.index), "the place the core knows").toEqual([2, 3, 4, 5, 0, 1]);
      await look("edits-open");
      await tall(page, ".changes > button");
      await edits.getByRole("button", { name: say("Full screen", "Toàn màn hình") }).last().click();
      await expect(full.locator(".diff-row")).toHaveCount(40);
      await look("edits-full");
      await page.keyboard.press("Escape");
      await expect(full).toHaveCount(0);
      const old = page.locator(".edits").last();
      await expect(old.locator("summary")).toHaveText(new RegExp(`^${say("Edited 1 file", "Đã sửa 1 file")}\\s*$`));
      await old.locator("summary").click();
      await old.getByRole("button", { name: /a\.md/ }).click();
      await expect(old.locator(".diff-row")).toHaveCount(2);

      // The same card on the home screen.
      cards = [all[0]!];
      await named(back).click();
      await expect(page.locator(".card.ask .actions button")).toHaveText([allow, deny, say("Open chat", "Mở chat")]);
      await look("card-home");
    });
  });
}
