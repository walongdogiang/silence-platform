import { expect, test } from "./fixtures";

// T-199: Electron 44+ replaced clipboard.writeImage with the W3C-style clipboard.write. "Copy image"
// goes renderer → main (`silence-copy-image`), so check the main handler really puts a PNG on the
// system clipboard, and still refuses bytes that are not a PNG.
const PNG_1X1 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==";

test("copy image writes the PNG to the system clipboard and refuses non-PNG bytes", async ({ studio }) => {
  const { win, app } = studio;
  const copy = (b64: string) =>
    win.evaluate(async (data) => {
      const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
      return window.silence.copyImage!(bytes);
    }, b64);

  // This is the real system clipboard: give the text back to whoever runs the tests.
  const saved = await app.evaluate(({ clipboard }) => clipboard.readText());
  try {
    await app.evaluate(({ clipboard }) => clipboard.writeText("before"));
    expect(await copy(btoa("not a png"))).toBe(false);
    expect(await app.evaluate(({ clipboard }) => clipboard.readText())).toBe("before");

    expect(await copy(PNG_1X1)).toBe(true);
    const back = await app.evaluate(async ({ clipboard, nativeImage }) => {
      const items = await clipboard.read();
      const png = items.find((i) => i.types.includes("image/png"));
      if (!png) return null;
      const blob = (await png.getType("image/png")) as Blob;
      return nativeImage.createFromBuffer(Buffer.from(await blob.arrayBuffer())).getSize();
    });
    expect(back).toEqual({ width: 1, height: 1 });
  } finally {
    await app.evaluate(({ clipboard }, text) => clipboard.writeText(text), saved);
  }
});
