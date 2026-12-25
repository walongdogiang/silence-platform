import { expect, test } from "./fixtures";

// T-342: a message of images only is sent. The fake AI answers with the text it got: the placeholder, never a blank.
const PNG_1X1 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==";

test("an image without text is sent and answered", async ({ studio }) => {
  const { win } = studio;
  const main = win.getByRole("main");
  const send = win.getByRole("button", { name: "Send", exact: true });
  await expect(send).toBeDisabled();
  await win.locator('input[type="file"]').first().setInputFiles({ name: "a.png", mimeType: "image/png", buffer: Buffer.from(PNG_1X1, "base64") });
  await expect(win.getByRole("button", { name: /Remove image/i })).toBeVisible();
  await send.click();
  await expect(main.getByText("Fake reply: [Image #1]")).toBeVisible();
  await expect(main.locator(".msg-images img")).toHaveCount(1);
  await expect(win.getByRole("alert")).toHaveCount(0);
  await expect(win.getByRole("button", { name: /Remove image/i })).toHaveCount(0);
  await win.screenshot({ path: test.info().outputPath("image-only.png") });

  // The next message goes on as usual, and names the chat.
  await studio.send("what is it");
  await expect(main.getByText("Fake reply: what is it")).toBeVisible();
  await expect(main.getByRole("tab", { name: /What is it/ })).toBeVisible();
});
