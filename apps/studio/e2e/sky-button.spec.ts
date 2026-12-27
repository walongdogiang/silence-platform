// Open workspace on the empty screen: the sky button (docs/frontend/tokens.md) has its picture and its own font, and opens the folder.
import { expect, test } from "./fixtures";

test("with no folder open, the sky button is drawn in full in both themes and opens the folder", async ({ studio }, info) => {
  const { win } = studio;
  // Back to the first start: Studio forgets its folder and chats.
  await win.evaluate(() => localStorage.clear());
  await win.reload();
  const sky = win.getByRole("main").getByRole("button", { name: "Open workspace", exact: true });
  await expect(sky).toBeVisible({ timeout: 30_000 });
  // `check` is false until the font file is in; a missing picture fails to decode.
  await expect.poll(() => win.evaluate(() => document.fonts.check('900 19px "Nunito Sky"', "Open workspace"))).toBe(true);
  await sky.evaluate(async (b) => {
    const img = new Image();
    img.src = /url\("(.+?)"\)/.exec(getComputedStyle(b).backgroundImage)![1]!;
    await img.decode();
  });
  const box = (await sky.boundingBox())!;
  expect([box.width, box.height]).toEqual([224, 56]);
  for (const theme of ["dark", "light"]) {
    await win.evaluate((t) => void (document.documentElement.dataset.theme = t), theme);
    await win.waitForTimeout(250);
    await win.screenshot({ path: info.outputPath(`sky-${theme}.png`), animations: "disabled" });
    await sky.screenshot({ path: info.outputPath(`button-${theme}.png`), scale: "device" });
  }
  await sky.hover();
  await win.screenshot({ path: info.outputPath("sky-hover.png") });
  await sky.click();
  await expect(sky).toBeHidden({ timeout: 30_000 });
  await expect(win.getByRole("textbox", { name: /for skills, @ for context/ })).toBeVisible({ timeout: 20_000 });
});
