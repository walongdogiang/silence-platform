// Settings → Phone (T-015.3) end to end: turn phone access on, get the pairing link, and check that the real
// core serves the phone web app (T-015.2) and accepts that code on its WebSocket. Port 47615 is fixed (T-014).
import { readFileSync } from "node:fs";
import { request } from "node:http";
import path from "node:path";
import { expect, launchStudio, openNewChat, test, type Studio } from "./fixtures";

/** Not the real 47615: the user's own Studio may be listening there. */
const PORT = 47695;
const ENV = { SILENCE_REMOTE_PORT: String(PORT) };

async function withStudio(run: (studio: Studio) => Promise<void>): Promise<void> {
  const studio = await launchStudio({ fakeAi: true, env: ENV });
  try {
    await run(studio);
  } finally {
    await studio.dispose();
  }
}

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

test("Settings → Phone turns access on and pairs with a link the core accepts", async () => {
  await withStudio(async (studio) => {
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
});

// The picker change reaches the core before any turn: a turn sent from the phone runs that model, not the
// chat's default (seen on a real phone: a new chat on Haiku answered as Sonnet, T-015).
test("a phone turn runs the model picked in Studio even before Studio sent a turn", async () => {
  await withStudio(async (studio) => {
    const { win } = studio;
    await openNewChat(win);
    await win.getByRole("button", { name: "AI, model and effort" }).click();
    // A model other than the one the chat was created with.
    const row = win.locator(".model-list .model-row:not(.model-auto):not(.off):not(.active)").first();
    await expect(row).toBeVisible();
    await row.click();

    type Rpc = <T>(method: string, params?: unknown) => Promise<T>;
    const rpc = <T>(method: string, params?: unknown) => win.evaluate(([m, p]) => (window as unknown as { silence: { rpc: Rpc } }).silence.rpc(m as string, p), [method, params] as const) as Promise<T>;
    const { token } = await rpc<{ token: string }>("remote.set", { enabled: true });
    try {
      const { sessions } = await rpc<{ sessions: Array<{ session_id: string; live: boolean }> }>("session.list", { external: false });
      const live = sessions.filter((x) => x.live);
      expect(live).toHaveLength(1);
      const id = live[0]!.session_id;
      // The phone: attach, send a message.
      const answer = await win.evaluate(
        ([url, tok, sid]) =>
          new Promise<string>((resolve) => {
            const ws = new WebSocket(url!, ["silence.v1", `auth.${tok}`]);
            const send = (n: number, method: string, params: unknown) => ws.send(JSON.stringify({ jsonrpc: "2.0", id: n, method, params }));
            ws.onopen = () => send(1, "session.create", { reopen_session_id: sid });
            ws.onmessage = (e) => {
              const m = JSON.parse(String(e.data)) as { id?: number; error?: { message: string } };
              if (m.id === 1) send(2, "session.prompt", { session_id: sid, text: "which model?" });
              else if (m.id === 2) (ws.close(), resolve(m.error ? m.error.message : "ok"));
            };
            ws.onerror = () => resolve("refused");
          }),
        [`ws://127.0.0.1:${PORT}/rpc`, token, id],
      );
      expect(answer).toBe("ok");
      const dir = (await rpc<{ path: string }>("core.data_dir")).path;
      const user = () =>
        readFileSync(path.join(dir, "chats", id, "chat.jsonl"), "utf8")
          .split("\n")
          .filter(Boolean)
          .map((l) => JSON.parse(l) as { type: string; model?: string });
      await expect.poll(() => user().some((r) => r.type === "user")).toBe(true);
      const created = user().find((r) => r.type === "chat.start")?.model ?? "";
      const turn = user().find((r) => r.type === "user")?.model ?? "";
      // Before the fix the phone's turn ran the model the chat was created with.
      expect(turn).toBeTruthy();
      expect(turn).not.toBe(created);
    } finally {
      await rpc("remote.set", { enabled: false });
    }
  });
});
