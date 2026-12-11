// Settings → Phone (T-015.3) end to end: turn phone access on, get the pairing link, and check that the real
// core serves the phone web app (T-015.2) and accepts that code on its WebSocket. Port 47615 is fixed (T-014).
import { request } from "node:http";
import { expect, test } from "./fixtures";

const PORT = 47615;

function get(path: string): Promise<{ status: number; body: string; csp: string }> {
  return new Promise((resolve, reject) => {
    request({ host: "127.0.0.1", port: PORT, path }, (res) => {
      let body = "";
      res.on("data", (c) => (body += c));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, body, csp: String(res.headers["content-security-policy"] ?? "") }));
    })
      .on("error", reject)
      .end();
  });
}

test("Settings → Phone turns access on and pairs with a link the core accepts", async ({ studio }) => {
  const { win } = studio;
  await win.getByRole("button", { name: "Settings", exact: true }).click();
  const dialog = win.getByRole("dialog", { name: "Settings" });
  await dialog.getByRole("button", { name: "Phone" }).click();
  await expect(dialog.getByRole("status")).toContainText("Off.");

  await dialog.getByRole("switch", { name: "Phone access" }).click();
  await expect(dialog.getByRole("status")).toContainText(`listening on 127.0.0.1:${PORT}`);
  // The first code comes with turning it on; without an address only the code can be copied.
  await expect(dialog.getByText("Enter the phone address above to get a link")).toBeVisible();
  await expect(dialog.getByRole("img", { name: "Pairing QR code" })).toHaveCount(0);
  await dialog.getByPlaceholder("https://my-pc.tail1234.ts.net").fill(`http://127.0.0.1:${PORT}/`);
  const link = (await dialog.locator(".phone-link").textContent()) ?? "";
  expect(link).toMatch(new RegExp(`^http://127\\.0\\.0\\.1:${PORT}/#k=[A-Za-z0-9_-]{43}$`));
  const token = decodeURIComponent(link.split("#k=")[1]!);
  // The same link as a QR code for the phone camera (T-189); none before an address is set.
  await expect(dialog.getByRole("img", { name: "Pairing QR code" })).toBeVisible();
  if (process.env.SILENCE_E2E_SHOT) await dialog.locator(".phone-code").screenshot({ path: process.env.SILENCE_E2E_SHOT });

  // The phone web app is served, with its CSP, and the code opens the WebSocket.
  const page = await get("/");
  expect(page.status).toBe(200);
  expect(page.body).toContain('<link rel="manifest"');
  expect(page.csp).toContain("default-src 'none'");
  const pong = await win.evaluate(
    ([url, tok]) =>
      new Promise<string>((resolve) => {
        const ws = new WebSocket(url!, ["silence.v1", `auth.${tok}`]);
        ws.onopen = () => ws.send(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "core.ping" }));
        ws.onmessage = (e) => (ws.close(), resolve(String(e.data)));
        ws.onerror = () => resolve("refused");
      }),
    [`ws://127.0.0.1:${PORT}/rpc`, token],
  );
  expect(JSON.parse(pong)).toMatchObject({ id: 1, result: "pong" });

  // A new code needs a second click, and the old one stops working.
  await dialog.getByRole("button", { name: "New pairing code" }).click();
  await dialog.getByRole("button", { name: "Disconnect the paired phone and make a new code?" }).click();
  await expect(dialog.locator(".phone-link")).not.toHaveText(link);

  await dialog.getByRole("switch", { name: "Phone access" }).click();
  await expect(dialog.getByRole("status")).toContainText("Off.");
  await expect(get("/")).rejects.toThrow();
});
