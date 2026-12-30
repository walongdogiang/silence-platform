import zlib from "node:zlib";
import type { ElectronApplication, Page, TestInfo } from "@playwright/test";
import { expect, test } from "./fixtures";

// T-372.16: images have numbers that run on through the chat, and the AI is told the ones the user sees (the fake AI answers with
// the text it got).

function crc(b: Buffer): number {
  let c = 0xffffffff;
  for (const x of b) {
    c ^= x;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type: string, data: Buffer): Buffer {
  const body = Buffer.concat([Buffer.from(type), data]);
  const [len, sum] = [Buffer.alloc(4), Buffer.alloc(4)];
  len.writeUInt32BE(data.length);
  sum.writeUInt32BE(crc(body));
  return Buffer.concat([len, body, sum]);
}
/** A picture of one colour, another for each `n`. */
function picture(n: number): { name: string; mimeType: string; buffer: Buffer } {
  const [w, h] = [160, 110];
  const head = Buffer.alloc(13);
  head.writeUInt32BE(w, 0);
  head.writeUInt32BE(h, 4);
  head.set([8, 2], 8);
  const row = Buffer.concat([Buffer.from([0]), Buffer.concat(Array.from({ length: w }, () => Buffer.from([(n * 67) % 256, (n * 131) % 256, (n * 29 + 90) % 256])))]);
  const data = zlib.deflateSync(Buffer.concat(Array.from({ length: h }, () => row)));
  return { name: `p${n}.png`, mimeType: "image/png", buffer: Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", head), chunk("IDAT", data), chunk("IEND", Buffer.alloc(0))]) };
}
const pictures = (from: number, count: number) => Array.from({ length: count }, (_, i) => picture(from + i));

const size = (app: ElectronApplication, w: number, h: number) =>
  app.evaluate(({ BrowserWindow }, [w, h]) => {
    const win = BrowserWindow.getAllWindows()[0]!;
    win.unmaximize();
    win.setContentSize(w!, h!);
  }, [w, h]);

async function look(win: Page, info: TestInfo, name: string): Promise<void> {
  for (const theme of ["light", "dark"]) {
    await win.evaluate((t) => void (document.documentElement.dataset.theme = t), theme);
    await win.screenshot({ path: info.outputPath(`${name}-${theme}.png`), animations: "disabled" });
  }
}

test("images are numbered through the chat; a click names one, and the text follows when one is removed", async ({ studio }, info) => {
  const { win, app } = studio;
  await size(app, 1366, 728);
  const main = win.getByRole("main");
  const file = win.locator('.composer input[type="file"]');
  const box = win.locator(".composer textarea");
  const row = win.locator(".composer-images");
  const nums = row.locator(".img-num");
  const send = win.getByRole("button", { name: "Send", exact: true });

  await file.setInputFiles(pictures(1, 3));
  await expect(nums).toHaveText(["1", "2", "3"]);
  await expect(nums.first()).toHaveCSS("opacity", "0");
  await row.locator("img").nth(1).hover();
  for (const n of [0, 1, 2]) await expect(nums.nth(n)).toHaveCSS("opacity", "1");
  await box.fill("look at");
  await row.getByRole("button", { name: "Mention image 2 in your message" }).click();
  await expect(box).toHaveValue("look at [Image #2] ");
  await expect(box).toBeFocused();
  await win.keyboard.type("closely");
  await send.click();
  await expect(main.getByText("Fake reply: look at [Image #2] closely")).toBeVisible();
  await expect(main.getByText("Attached to this message, in this order: [Image #1], [Image #2], [Image #3]")).toBeVisible();
  // What the user wrote is shown as written.
  await expect(main.locator(".msg-bubble")).toHaveText("look at [Image #2] closely");

  // The next message goes on at 4; a sent image can be named too.
  await file.setInputFiles(pictures(4, 3));
  await expect(nums).toHaveText(["4", "5", "6"]);
  await main.locator(".msg-images").hover();
  await look(win, info, "sent-and-draft");
  await main.getByRole("button", { name: "Mention image 1 in your message" }).click();
  await nums.nth(1).click();
  await nums.nth(2).click();
  await expect(box).toHaveValue("[Image #1] [Image #5] [Image #6] ");
  await row.getByRole("button", { name: "Remove image 5" }).click();
  await expect(nums).toHaveText(["4", "5"]);
  await expect(box).toHaveValue("[Image #1] [Image #5] ");
  await send.click();
  await expect(main.getByText("Attached to this message, in this order: [Image #4], [Image #5]")).toBeVisible();

  // Rewind to the first (the fake AI has no transcript to cut in the middle of): the message is back with its numbers, and what was
  // in the box below it gets the ones after.
  await file.setInputFiles(pictures(7, 1));
  await expect(nums).toHaveText(["6"]);
  await box.fill("then [Image #6]");
  await main.locator(".msg-bubble").first().click({ button: "right" });
  await win.getByRole("menuitem", { name: /^Rewind to here/ }).click();
  await win.getByRole("button", { name: "Rewind", exact: true }).click();
  await expect(nums).toHaveText(["1", "2", "3", "4"], { timeout: 20_000 });
  await expect(box).toHaveValue("look at [Image #2] closely\n\nthen [Image #4]");
});

test("at most 20 images: the first that fit stay, the others are named; the row scrolls", async ({ studio }, info) => {
  const { win, app } = studio;
  await size(app, 1366, 728);
  const main = win.getByRole("main");
  const file = win.locator('.composer input[type="file"]');
  const row = win.locator(".composer-images");
  await file.setInputFiles(pictures(1, 22));
  await expect(row.locator("img")).toHaveCount(20);
  await expect(win.getByText("At most 20 images per message. Not added: p21.png, p22.png.")).toBeVisible();
  expect((await row.boundingBox())!.height).toBeLessThanOrEqual(133);
  await row.locator("img").first().hover();
  await look(win, info, "twenty-draft");
  await win.getByRole("button", { name: "Send", exact: true }).click();
  await expect(main.getByText(/^Fake reply: \[Image #1\].*\[Image #20\]$/)).toBeVisible();
  await expect(main.locator(".msg-images img")).toHaveCount(20);
  await main.locator(".msg-images").hover();
  await look(win, info, "twenty-sent");
  await main.locator(".msg-image").nth(5).hover();
  await win.screenshot({ path: info.outputPath("twenty-one-image.png") });

  // Still there, with their numbers, once the page was loaded again.
  await win.reload();
  await expect(main.locator(".msg-images .img-num").last()).toHaveText("20", { timeout: 30_000 });
  await file.setInputFiles(pictures(30, 1));
  await expect(row.locator(".img-num")).toHaveText(["21"]);
});

test("a message that failed keeps its numbers; its images come back with the next ones", async ({ studio }) => {
  const { win } = studio;
  const box = win.locator(".composer textarea");
  await win.locator('.composer input[type="file"]').setInputFiles(pictures(1, 2));
  await box.fill("bad-request [Image #2]");
  await win.getByRole("button", { name: "Send", exact: true }).click();
  await expect(box).toHaveValue("bad-request [Image #4]", { timeout: 20_000 });
  await expect(win.locator(".composer-images .img-num")).toHaveText(["3", "4"]);
  // Rewind to it: once, not twice in the box.
  await win.getByRole("main").locator(".msg-bubble").click({ button: "right" });
  await win.getByRole("menuitem", { name: /^Rewind to here/ }).click();
  await win.getByRole("button", { name: "Rewind", exact: true }).click();
  await expect(box).toHaveValue("bad-request [Image #2]", { timeout: 20_000 });
  await expect(win.locator(".composer-images .img-num")).toHaveText(["1", "2"]);
});

test("images added while a turn ran stand after those of its message, when it fails; a note on a card takes the image it names", async ({ studio }) => {
  const { win } = studio;
  const box = win.locator(".composer textarea");
  const file = win.locator('.composer input[type="file"]');
  const nums = win.locator(".composer-images .img-num");
  await file.setInputFiles(pictures(1, 1));
  await box.fill("cli-crash [Image #1]");
  await win.getByRole("button", { name: "Send", exact: true }).click();
  await expect(win.locator(".composer-images")).toHaveCount(0);
  await file.setInputFiles(pictures(2, 1));
  await expect(box).toHaveValue("cli-crash [Image #2]", { timeout: 30_000 });
  await expect(nums).toHaveText(["2", "3"]);

  for (const n of [3, 2]) await win.getByRole("button", { name: `Remove image ${n}` }).click();
  await box.fill("ask");
  await win.getByRole("button", { name: "Send", exact: true }).click();
  await expect(win.getByRole("button", { name: "Deny", exact: true })).toBeVisible({ timeout: 20_000 });
  await file.setInputFiles(pictures(3, 1));
  await nums.first().click();
  await win.keyboard.type("like this");
  await win.keyboard.press("Enter");
  await expect(win.getByRole("main").getByText("Attached to this message, in this order: [Image #2]")).toBeVisible({ timeout: 30_000 });
  await expect(win.locator(".composer-images")).toHaveCount(0);
});
