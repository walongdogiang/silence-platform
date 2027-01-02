// Sending from the phone (T-327.6): messages while a turn runs, pictures, what stands behind the +, and stopping everything.
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { _electron as electron, type Page } from "@playwright/test";
import { expect, openNewChat, studioDir, test } from "./fixtures";
import { camera, CUT, english, looks, openPhone, rpc, withPhoneStudio } from "./phoneApp";

const PORT = 47697;
/** A turn is over only after its snapshots, some 30 runs of git: on a busy computer that alone takes half a minute. */
const TURN = { timeout: 90_000 };
/** 600 × 400, half of it red: drawn in the page, so that it is a real picture. */
const picture = async (page: Page, type = "image/png") =>
  Buffer.from(
    await page.evaluate(async (t) => {
      const c = Object.assign(document.createElement("canvas"), { width: 600, height: 400 });
      const x = c.getContext("2d")!;
      x.fillStyle = "#c33";
      x.fillRect(0, 0, 300, 400);
      return c.toDataURL(t).split(",")[1]!;
    }, type),
    "base64",
  );
const tall = async (page: Page, css: string) => {
  for (const b of await page.locator(css).all()) if (await b.isVisible()) expect((await b.boundingBox())!.height, `${css} ${await b.textContent()}`).toBeGreaterThanOrEqual(43.9);
};
const sheet = (page: Page) => page.getByRole("dialog");

test("an AI that is signed out: the phone says so and where to sign in, and hears by itself when it is over (T-437.2)", async ({}, info) => {
  test.setTimeout(180_000);
  await withPhoneStudio(PORT, async (studio) => {
    await openNewChat(studio.win);
    await rpc(studio.win, "phone.set", { allow: studio.repo });
    const list = (more: object) => ({ ais: [{ id: "claude", name: "Claude", installed: true, features: { images: true, model: true }, ...more }], default: "claude" });
    const { page, answers } = await openPhone(studio, PORT, { answers: { "ai.list": list({ signedOut: true }) } });
    const out = page.getByText("Claude is not signed in. Sign in on your computer: Settings → Accounts.");
    await page.locator("footer textarea").focus();
    await expect(out).toBeVisible();
    await page.screenshot({ path: info.outputPath("new-chat.png") });
    await page.locator(".line .go").first().click();
    await expect(out).toBeVisible();
    await page.getByPlaceholder("Message").fill("signed-out");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    await expect(page.getByText("Do this on your computer: open Settings → Accounts there and sign in.")).toBeVisible(TURN);
    await page.screenshot({ path: info.outputPath("chat.png") });
    answers["ai.list"] = list({});
    await expect(out).toHaveCount(0, { timeout: 30_000 });
    // Signed out on the computer while the phone is open.
    await page.clock.install();
    await page.getByRole("button", { name: "Back", exact: true }).click();
    await page.locator(".line .go").first().click();
    await expect(page.getByPlaceholder("Message")).toBeVisible();
    await expect(out).toHaveCount(0);
    answers["ai.list"] = list({ signedOut: true });
    await page.clock.fastForward(61_000);
    await expect(out).toBeVisible();
  });
});

test("messages while a turn runs wait in the core, go out once and in order, and stay when the user stops (T-327.6)", async ({}, info) => {
  test.setTimeout(400_000);
  await withPhoneStudio(PORT, async (studio) => {
    const { win, dataDir, repo } = studio;
    await openNewChat(win);
    await rpc(win, "phone.set", { allow: repo });
    const { page, answers, calls } = await openPhone(studio, PORT);
    let look = looks(page, camera(page, info));
    await page.locator(".line .go").first().click();
    const box = page.getByPlaceholder("Message");
    const send = page.getByRole("button", { name: "Send", exact: true });
    const waiting = page.getByRole("region", { name: "Messages that wait" });
    const inStudio = win.getByRole("region", { name: "Messages from your phone that wait" });
    const say = async (text: string) => {
      await box.fill(text);
      await send.click();
      await expect(box).toHaveValue("");
    };

    await say("retry-busy please");
    await expect(page.getByRole("button", { name: "Stop", exact: true })).toBeVisible();
    await say("second");
    await say("third");
    await expect(waiting.locator(".bubble")).toHaveText(["second", "third"]);
    await expect(waiting.getByText("Goes out when this turn is over")).toHaveCount(2);
    await expect(inStudio.locator(".quota-bar")).toHaveCount(2);
    await win.screenshot({ path: info.outputPath("studio-waiting.png"), animations: "disabled" });
    await waiting.getByRole("button", { name: "Remove “third”" }).click();
    await expect(page.getByText("Fake reply: second")).toBeVisible(TURN);
    await expect(page.locator(".bubble", { hasText: "second" })).toHaveCount(1);
    await expect(waiting).toHaveCount(0);
    await expect(inStudio).toHaveCount(0);
    await expect(win.getByText("Fake reply: second")).toBeVisible(TURN);
    await expect(page.getByText("third")).toHaveCount(0);

    // Stop: what waited stays, until the user says.
    await say("slow one");
    await expect(page.locator(".now")).toHaveText("shell echo slow", TURN);
    await say("after the stop");
    await say("not this");
    await tall(page, ".waits button");
    await look("waiting");
    await page.getByRole("button", { name: "Stop", exact: true }).click();
    await expect(waiting.getByText("Not sent: you pressed Stop")).toHaveCount(2);
    await tall(page, ".waits button");
    await look("waiting-held");
    await expect(inStudio.getByText("Not sent: the turn was stopped.")).toHaveCount(2);
    await win.screenshot({ path: info.outputPath("studio-held.png"), animations: "disabled" });
    await inStudio.locator(".quota-bar", { hasText: "not this" }).getByRole("button", { name: "Remove" }).click();
    await expect(waiting.locator(".bubble")).toHaveText(["after the stop"]);
    await waiting.getByRole("button", { name: "Send now" }).click();
    await expect(page.getByText("Fake reply: after the stop")).toBeVisible(TURN);

    // The connection is cut when it is sent: it goes out again by itself, and once.
    answers["session.prompt"] = CUT;
    await box.fill("only once");
    await send.click();
    await expect(page.getByText("This is sent again as soon as it is back.")).toBeVisible();
    await look("send-lost");
    await expect.poll(() => calls.filter((c) => c.params.text === "only once").length).toBeGreaterThan(1);
    delete answers["session.prompt"];
    await expect(page.getByText("Fake reply: only once")).toBeVisible(TURN);
    await expect(box).toHaveValue("");
    expect(new Set(calls.filter((c) => c.params.text === "only once").map((c) => c.params.request_id)).size).toBe(1);

    // The chat is left before it is known whether it arrived: it is still there, and goes out when the user says so.
    answers["session.prompt"] = () => new Promise(() => undefined);
    await box.fill("not lost");
    await send.click();
    await expect(page.getByText("Sending…")).toBeVisible();
    await expect(box).toBeEnabled();
    await box.fill("the next one");
    await expect(send).toBeDisabled();
    await page.getByRole("button", { name: "Back", exact: true }).click();
    delete answers["session.prompt"];
    await page.locator(".line .go").first().click();
    await expect(page.getByText(/This may not have been sent/)).toBeVisible();
    await expect(box).toHaveValue("the next one");
    await tall(page, ".waits button");
    await look("send-unsure");
    await page.getByRole("button", { name: "Send again" }).click();
    await expect(page.getByText("Fake reply: not lost")).toBeVisible(TURN);
    await expect(page.locator(".bubble", { hasText: "not lost" })).toHaveCount(1);
    await expect(box).toHaveValue("the next one");

    // Stop everything, from the home screen.
    await say("slow again");
    await expect(page.locator(".now")).toHaveText("shell echo slow", TURN);
    await say("kept");
    await page.getByRole("button", { name: "Back", exact: true }).click();
    await expect(page.locator(".line .dot-run")).toBeVisible();
    await page.getByRole("button", { name: "Computer" }).click();
    await expect(sheet(page)).toContainText("0 waiting for you · 1 running");
    await look("computer");
    await sheet(page).getByRole("button", { name: "Stop everything" }).click();
    await expect(sheet(page)).toContainText("Stop every chat and the background job?");
    await tall(page, "dialog button");
    await look("computer-sure");
    await sheet(page).getByRole("button", { name: "Cancel" }).click();
    expect(calls.some((c) => c.method === "core.stop_all")).toBe(false);
    await sheet(page).getByRole("button", { name: "Stop everything" }).click();
    await sheet(page).getByRole("button", { name: "Stop everything" }).click();
    await expect(sheet(page)).toContainText("Everything is stopped. 1 message was kept in its chat.");
    await look("computer-stopped");
    await page.keyboard.press("Escape");
    await expect(sheet(page)).toHaveCount(0);
    await expect(win.getByRole("button", { name: "Stop", exact: true })).toHaveCount(0);

    // Studio is closed while one waits: said on the home screen, sent when the user says so.
    await studio.app.close();
    const app = await electron.launch({ args: [studioDir, `--user-data-dir=${studio.profileDir}`], env: studio.env });
    try {
      const again = await app.firstWindow();
      const { page: p2 } = await openPhone({ ...studio, app, win: again }, PORT);
      look = looks(p2, camera(p2, info));
      const need = p2.getByRole("region", { name: "Needs you" });
      await expect(need).toContainText("1 message was not sent");
      await look("home-unsent");
      await need.getByRole("button", { name: "Open chat" }).click();
      const held = p2.getByRole("region", { name: "Messages that wait" });
      await expect(held).toContainText("Not sent: the chat or 5ilence was closed");
      await held.getByRole("button", { name: "Send now" }).click();
      await expect(p2.getByText("Fake reply: kept")).toBeVisible(TURN);
      await expect(held).toHaveCount(0);
      // Of every chat: the new start has one of its own, without a message.
      const users = readdirSync(path.join(dataDir, "chats"))
        .flatMap((id) => readFileSync(path.join(dataDir, "chats", id, "chat.jsonl"), "utf8").split("\n").filter(Boolean))
        .map((l) => JSON.parse(l) as { type: string; text: string })
        .filter((r) => r.type === "user")
        .map((r) => r.text);
      expect(users).toEqual(["retry-busy please", "second", "slow one", "after the stop", "only once", "not lost", "slow again", "kept"]);
    } finally {
      await app.close().catch(() => undefined);
    }
  });
});

test("the +: pictures in a chat and in a new one, and what is asked for often (T-327.6)", async ({}, info) => {
  test.setTimeout(400_000);
  await withPhoneStudio(PORT, async (studio) => {
    const { win, repo } = studio;
    await openNewChat(win);
    await rpc(win, "phone.set", { allow: repo });
    const { page, calls, answers } = await openPhone(studio, PORT);
    const look = looks(page, camera(page, info));
    const add = page.getByRole("button", { name: "Add", exact: true });
    const file = page.locator('input[type="file"]');
    const sent = (method: string) => calls.filter((c) => c.method === method).at(-1)!.params;
    await page.locator(".line .go").first().click();
    const box = page.getByPlaceholder("Message");

    await add.click();
    await expect(sheet(page).getByRole("button")).toHaveText(["Photo", "Command", "Run tests", "Commit and open PR", "Summarize chat"]);
    await tall(page, "dialog button");
    await look("add");
    await sheet(page).getByRole("button", { name: "Command" }).click();
    await expect(box).toHaveValue("/");
    expect(await box.evaluate((e) => document.activeElement === e)).toBe(true); // the window itself need not be in front
    await box.fill("");
    await add.click();
    await sheet(page).getByRole("button", { name: "Commit and open PR" }).click();
    await expect(box).toHaveValue("Commit the changes and open a pull request.");
    expect(calls.some((c) => c.method === "session.prompt")).toBe(false);
    // What is asked for at once leaves the box alone.
    await add.click();
    await sheet(page).getByRole("button", { name: "Run tests" }).click();
    await expect(page.getByText("Fake reply: Run the tests and tell me the result.")).toBeVisible(TURN);
    await expect(box).toHaveValue("Commit the changes and open a pull request.");

    // Pictures: one that cannot be read, at most four, one taken away again.
    await box.fill("");
    await add.click();
    const chooser = page.waitForEvent("filechooser");
    await sheet(page).getByRole("button", { name: "Photo" }).click();
    await (await chooser).setFiles({ name: "x.heic", mimeType: "image/heic", buffer: Buffer.from("no picture") });
    await expect(page.getByText("This phone's browser cannot open one of the pictures.")).toBeVisible();
    const png = { name: "a.png", mimeType: "image/png", buffer: await picture(page) };
    await file.setInputFiles([png, { name: "b.jpg", mimeType: "image/jpeg", buffer: await picture(page, "image/jpeg") }, png, png, png]);
    await expect(page.locator(".thumbs img")).toHaveCount(4);
    await expect(page.getByText("At most 4 pictures go with one message.")).toBeVisible();
    await tall(page, ".thumbs button");
    await look("pictures");
    for (const n of [4, 3]) await page.getByRole("button", { name: `Remove picture ${n}` }).click();
    await page.getByRole("button", { name: "Send", exact: true }).click();
    await expect(page.locator(".bubble").last()).toHaveText("2 pictures");
    await expect(page.locator(".thumbs")).toHaveCount(0);
    expect((sent("session.prompt").images as string[]).map((x) => x.slice(0, 22))).toEqual(["data:image/png;base64,", "data:image/jpeg;base64"]);
    await expect(win.getByText("2 image(s), #1–#2 (not kept in history)")).toBeVisible();
    await expect(page.getByRole("button", { name: "Stop", exact: true })).toHaveCount(0, TURN);
    await look("pictures-sent");

    // The AI takes none: said so, and they are still there.
    answers["session.prompt"] = Object.assign(new Error("x"), { reason: "no_images" });
    await file.setInputFiles([png]);
    await page.getByRole("button", { name: "Send", exact: true }).click();
    await expect(page.getByText("The AI of this chat takes no pictures.")).toBeVisible();
    await expect(page.locator(".thumbs img")).toHaveCount(1);
    delete answers["session.prompt"];

    // On the home screen everything goes into the box first, and a picture begins a chat.
    await page.getByRole("button", { name: "Back", exact: true }).click();
    const start = page.getByPlaceholder("Start a chat…");
    await add.click();
    await expect(sheet(page).getByRole("button")).toHaveText(["Photo", "Command", "Run tests", "Commit and open PR"]);
    await sheet(page).getByRole("button", { name: "Run tests" }).click();
    await expect(start).toHaveValue("Run the tests and tell me the result.");
    await start.fill("What is this?");
    await file.setInputFiles([png]);
    await expect(page.locator(".thumbs img")).toHaveCount(1);
    await expect(page.getByRole("button", { name: "As a background job" })).toBeDisabled();
    await expect(page.getByText("A background job takes no pictures.")).toBeVisible();
    await look("new-chat-picture");
    // The app is closed before it is sent: the text stays, the picture cannot, and that is said.
    await page.reload();
    await expect(page.getByText("The pictures are gone since the app was closed.")).toBeVisible();
    await expect(start).toHaveValue("What is this?");
    await look("new-chat-gone");
    await file.setInputFiles([png]);
    await page.getByRole("button", { name: "New chat" }).click();
    await expect(page.getByText("Fake reply: What is this?")).toBeVisible(TURN);
    await expect(page.locator(".bubble")).toHaveText(["What is this?1 picture"]);
    expect(sent("session.new").images).toHaveLength(1);
  });
});

test("the same in Vietnamese, with every reason why a message waits (T-327.6)", async ({}, info) => {
  await withPhoneStudio(PORT, async (studio) => {
    const long = "Nhớ kiểm cả trường hợp mật khẩu có dấu cách ở cuối, và một đường dẫn rất dài: packages/core/src/sessions/khong-co-khoang-trang-nao-o-day-ca.test.ts";
    const messages = [
      { id: "1", text: "Rồi chạy lại test", at: 1 },
      { id: "2", text: long, images: 2, at: 2 },
      ...["stopped", "plan", "closed", "off", "failed"].map((why, i) => ({ id: `h${i}`, text: `Tin ${i + 1}`, at: 3 + i, held: { why } })),
      { id: "c", text: "", images: 1, at: 9, held: { why: "failed", code: "no_images" } },
    ];
    const { page } = await openPhone(studio, PORT, {
      lang: "vi",
      answers: {
        "session.list": { sessions: [{ session_id: "a", title: "Sửa lỗi đăng nhập", workspace: "shop", live: true, archived: false, updated_at: new Date().toISOString(), prs: [] }], external: [] },
        "session.states": { chats: [{ session_id: "a", state: "idle", unsent: 2 }], cards: [] },
        "job.list": { jobs: [] },
        "session.create": { session_id: "a", reopened: true },
        "session.history": { records: [{ type: "user", turn: 1, text: "Sửa giúp tôi", images: 1 }], running: true, questions: [], permissions: [], waiting: messages },
        "core.stop_all": { chats: { stopped: 1, failed: ["a"] }, job: "failed", held: 2 },
      },
    });
    const look = looks(page, camera(page, info));
    const check = async (name: string) => {
      expect(await english(page), name).toEqual([]);
      await look(name);
    };
    await expect(page.getByRole("region", { name: "Cần bạn" })).toContainText("2 tin chưa gửi được");
    await check("vi-home-unsent");
    await page.getByRole("button", { name: "Máy tính" }).click();
    await sheet(page).getByRole("button", { name: "Dừng tất cả" }).click();
    await check("vi-computer-sure");
    await sheet(page).getByRole("button", { name: "Dừng tất cả" }).click();
    await expect(sheet(page)).toContainText("Chưa dừng được: Sửa lỗi đăng nhập, việc nền.");
    await check("vi-computer-failed");
    await page.keyboard.press("Escape");
    await page.locator(".line .go").first().click();
    await expect(page.getByRole("region", { name: "Tin đang chờ" }).locator(".waits")).toHaveCount(messages.length);
    await check("vi-waiting");
    await page.setViewportSize({ width: 360, height: 1500 });
    await check("vi-waiting-all");
    await page.setViewportSize({ width: 360, height: 640 });
    await page.getByRole("button", { name: "Thêm", exact: true }).click();
    await check("vi-add");
  });
});
