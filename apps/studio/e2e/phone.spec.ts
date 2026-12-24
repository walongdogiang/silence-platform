// Settings → Phone (T-015.3) end to end: turn phone access on, get the pairing link, and check that the real
// core serves the phone web app (T-015.2) and accepts that code on its WebSocket. Port 47615 is fixed (T-014).
import { mkdirSync, readdirSync, readFileSync, rmdirSync, rmSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import path from "node:path";
import { expect, launchStudio, openNewChat, test, type Studio } from "./fixtures";
import { camera, faintTexts, openPhone, rpc, type Json } from "./phoneApp";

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

// What the phone may do beyond looking (T-280.7), set in Studio and kept by the real core.
test("Settings → Phone: projects the phone may use, and messages to chats", async ({}, info) => {
  await withStudio(async (studio) => {
    const { win } = studio;
    await openNewChat(win);
    await win.getByRole("button", { name: "Settings", exact: true }).click();
    const dialog = win.getByRole("dialog", { name: "Settings" });
    await dialog.getByRole("button", { name: "Phone" }).click();
    await expect(dialog.getByText("Jobs from the phone")).toHaveCount(0);
    await dialog.getByRole("switch", { name: "Phone access" }).click();
    await dialog.getByRole("button", { name: /^Allow / }).click();
    const project = dialog.locator(".phone-projects li");
    await expect(project).toHaveCount(1);
    await expect(dialog.getByRole("button", { name: /^Allow / })).toHaveCount(0);
    const chats = dialog.getByRole("switch", { name: "Messages to chats" });
    await expect(chats, "allowing a project leaves it as it was").toBeChecked();
    await win.screenshot({ path: info.outputPath("settings-phone.png"), animations: "disabled" });

    // The PIN (T-280.14): the real core keeps it, and locks it.
    const row = dialog.locator('[data-setting="phone-pin"]');
    await expect(row).toContainText("Not set, so the phone cannot push anything.");
    const field = row.getByLabel("PIN for GitHub");
    await expect(row.getByRole("button", { name: "Set PIN" })).toBeDisabled();
    await field.fill("123456");
    await row.getByRole("button", { name: "Set PIN" }).click();
    await expect(row.getByRole("alert")).toContainText("too easy to guess");
    await row.scrollIntoViewIfNeeded();
    await win.screenshot({ path: info.outputPath("settings-pin-easy.png"), animations: "disabled" });
    await field.fill("314159");
    await field.press("Enter");
    await expect(row.getByRole("status")).toHaveText("PIN saved.");
    await expect(field).toHaveValue("");
    await expect(row.getByRole("button", { name: "Change PIN" })).toBeVisible();
    await expect(row.getByRole("status")).toBeInViewport({ ratio: 1 });
    await win.screenshot({ path: info.outputPath("settings-pin-set.png"), animations: "disabled" });

    // Removing it (T-319): asked first, and the row is then as before there was one.
    const remove = row.getByRole("button", { name: "Remove PIN…" });
    const ask = win.getByRole("alertdialog", { name: "Remove the PIN?" });
    const pin = async () => (await rpc<{ pin: string }>(win, "phone.settings")).pin;
    await remove.click();
    await expect(ask.getByRole("button", { name: "Cancel" })).toBeFocused();
    await win.screenshot({ path: info.outputPath("settings-pin-remove.png"), animations: "disabled" });
    await win.keyboard.press("Escape");
    await expect(ask).toHaveCount(0);
    await expect(remove, "Esc closed the question, not Settings").toBeFocused();
    expect(await pin()).toBe("set");
    await field.fill("2718");
    await remove.click();
    await ask.getByRole("button", { name: "Remove PIN" }).click();
    await expect(row.getByRole("status")).toHaveText("PIN removed.");
    await expect(row).toContainText("Not set, so the phone cannot push anything.");
    await expect(remove).toHaveCount(0);
    await expect(row.getByRole("button", { name: "Set PIN" })).toBeDisabled();
    await expect(field).toHaveValue("");
    await expect(field).toBeFocused();
    expect(await pin()).toBe("none");
    await win.screenshot({ path: info.outputPath("settings-pin-removed.png"), animations: "disabled" });

    // Locked by five wrong tries of a phone: it can be removed all the same, also after the disk refused once.
    await field.fill("314159");
    await field.press("Enter");
    await expect(row.getByRole("status")).toHaveText("PIN saved.");
    const { token } = await rpc<{ token: string }>(win, "remote.set", { enabled: true, rotate: true });
    const tries = await win.evaluate(
      ([url, tok]) =>
        new Promise<string[]>((resolve, reject) => {
          const ws = new WebSocket(url!, ["silence.v1", `auth.${tok}`]);
          const said: string[] = [];
          const send = () => ws.send(JSON.stringify({ jsonrpc: "2.0", id: said.length, method: "job.push", params: { id: "x", token: "x", pin: "271828" } }));
          ws.onopen = send;
          ws.onmessage = (e) => {
            const m = JSON.parse(String(e.data)) as { id?: number; error?: { data?: { code?: string } } };
            if (m.id === undefined) return;
            said.push(m.error?.data?.code ?? "?");
            if (said.length < 5) send();
            else (ws.close(), resolve(said));
          };
          ws.onerror = () => reject(new Error("refused"));
        }),
      [`ws://127.0.0.1:${PORT}/rpc`, token],
    );
    expect(tries).toEqual([...Array<string>(4).fill("pin_wrong"), "pin_locked"]);
    await dialog.getByRole("button", { name: "About" }).click();
    await dialog.getByRole("button", { name: "Phone" }).click();
    await expect(row.getByRole("alert")).toContainText("Locked after 5 wrong tries.");
    await row.scrollIntoViewIfNeeded();
    await win.screenshot({ path: info.outputPath("settings-pin-locked.png"), animations: "disabled" });
    const file = path.join((await rpc<{ path: string }>(win, "core.data_dir")).path, "phone.json");
    const kept = readFileSync(file, "utf8");
    rmSync(file);
    mkdirSync(file); // nothing can be written there
    await remove.click();
    await ask.getByRole("button", { name: "Remove PIN" }).click();
    await expect(row.locator(".phone-pin-bad")).toBeInViewport({ ratio: 1 });
    await expect(remove).toBeFocused();
    expect(await pin()).toBe("locked");
    await win.screenshot({ path: info.outputPath("settings-pin-remove-failed.png"), animations: "disabled" });
    rmdirSync(file);
    writeFileSync(file, kept);
    await remove.click();
    await ask.getByRole("button", { name: "Remove PIN" }).click();
    await expect(row.getByRole("status")).toHaveText("PIN removed.");
    await expect(row).toContainText("Not set, so the phone cannot push anything.");
    expect(await pin()).toBe("none");

    const { page } = await openPhone(studio, PORT);
    await page.getByRole("button", { name: "New job" }).click();
    await expect(page.locator(".field strong")).toHaveText((await project.locator("strong").textContent()) ?? "");
    // The real core of a fake-AI run has no sandbox, and says so.
    await expect(page.getByText("The sandbox is not installed on the computer yet.")).toBeVisible();
    await page.getByRole("button", { name: "Back" }).click();
    await page.locator(".chat-row:not(.job-row)").first().click();
    await expect(page.getByPlaceholder("Message")).toBeVisible();
    await page.getByRole("button", { name: "Back" }).click();
    await chats.click();
    await expect(chats).not.toBeChecked();
    await page.locator(".chat-row:not(.job-row)").first().click();
    await expect(page.getByText("Messages from the phone to chats are off.")).toBeVisible();
    await expect(page.getByPlaceholder("Message")).toHaveCount(0);
    await camera(page, info)("chat-off");

    await dialog.getByRole("button", { name: /^Remove / }).click();
    await expect(project).toHaveCount(0);
    await rpc(win, "remote.set", { enabled: false });
  });
});

const minutesAgo = (n: number) => new Date(Date.now() - n * 60_000).toISOString();
const chat = (id: string, over: Json) => ({ session_id: id, title: "", workspace: "D:\\code\\shop", live: false, archived: false, updated_at: minutesAgo(200), ...over });

test("the home screen: chats that work here first, the others folded, Refresh and Unpair (T-191)", async ({}, info) => {
  await withStudio(async (studio) => {
    let sessions = [
      chat("a", { title: "Fix the login redirect", live: true, updated_at: minutesAgo(3) }),
      chat("b", { live: true, updated_at: minutesAgo(45) }),
      chat("c", { title: "Add CSV export" }),
      chat("d", { first_message: "Why does the tray icon disappear after a…" }),
      chat("e", {}),
      chat("f", {}),
      chat("g", { title: "Put away", archived: true }),
    ];
    const { page, calls } = await openPhone(studio, PORT, { answers: { "session.list": () => ({ sessions, external: [] }) } });
    const shot = camera(page, info);
    await page.emulateMedia({ colorScheme: "dark" });
    await expect(page.getByRole("button", { name: /Fix the login redirect/ })).toContainText("shop · 3 minutes ago");
    await expect(page.getByRole("button", { name: /Untitled chat/ })).toContainText("45 minutes ago");
    const closed = page.locator("details", { hasText: "Not started in Studio" });
    await expect(closed.locator("summary")).toContainText("4");
    await expect(page.getByText("Add CSV export")).toBeHidden();
    await shot("home-dark");
    await closed.locator("summary").click();
    await expect(page.getByText("To use one here, send a message in it in Studio first.")).toBeVisible();
    await expect(closed.locator(".closed-row")).toHaveText([/^Add CSV exportshop · 3 hours ago$/, /^Why does the tray icon/]);
    await expect(page.getByText("2 more are not shown. See them in Studio.")).toBeVisible();
    await expect(page.getByText("Put away")).toHaveCount(0);
    for (const colorScheme of ["dark", "light"] as const) {
      await page.emulateMedia({ colorScheme });
      expect(await faintTexts(page)).toEqual([]);
      await shot(`home-open-${colorScheme}`);
    }

    // Refresh, and the app coming back to the screen, read the list again.
    sessions = [chat("a", { title: "Renamed", live: true })];
    await page.getByRole("button", { name: "Refresh" }).click();
    await expect(page.getByRole("button", { name: /Renamed/ })).toBeVisible();
    sessions = [chat("a", { title: "Renamed again", live: true })];
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await expect(page.getByRole("button", { name: /Renamed again/ })).toBeVisible();

    // Unpair asks first; it also works while the computer cannot be reached.
    const paired = () => page.evaluate(() => localStorage.getItem("silence.remote.token") !== null);
    await page.getByRole("button", { name: "Unpair this phone…" }).click();
    const sure = page.getByRole("alertdialog", { name: "Unpair this phone?" });
    await expect(sure).toContainText("The code keeps working until you make a new one in Studio.");
    for (const colorScheme of ["dark", "light"] as const) {
      await page.emulateMedia({ colorScheme });
      expect(await faintTexts(page)).toEqual([]);
      await shot(`unpair-${colorScheme}`);
    }
    await sure.getByRole("button", { name: "Cancel" }).click();
    await expect(sure).toHaveCount(0);
    expect(await paired()).toBe(true);
    await studio.win.evaluate(() => (window as unknown as { silence: { rpc: (m: string, p: unknown) => Promise<unknown> } }).silence.rpc("remote.set", { enabled: false }));
    await expect(page.getByText(/Not connected\. Retrying/)).toBeVisible();
    await expect(page.getByRole("button", { name: "Refresh" })).toBeDisabled();
    await page.getByRole("button", { name: "Unpair this phone…" }).click();
    await sure.getByRole("button", { name: "Unpair", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Pair with 5ilence" })).toBeVisible();
    expect(await paired()).toBe(false);
    expect(await page.getByPlaceholder("Pairing link or code").evaluate((e) => getComputedStyle(e).fontSize)).toBe("16px");
    expect(await faintTexts(page)).toEqual([]);
    await shot("pair-light");
    expect(calls.filter((c) => c.method === "session.list").length).toBeGreaterThanOrEqual(3);
  });
});

test("the chat screen names what the next turn runs on, and it runs on that (T-191)", async ({}, info) => {
  await withStudio(async (studio) => {
    const { win, send, dataDir } = studio;
    await openNewChat(win);
    const { page } = await openPhone(studio, PORT);
    const shot = camera(page, info);
    await page.emulateMedia({ colorScheme: "dark" });
    await page.locator("button.chat-row").first().click();
    const line = page.locator(".next-turn");
    await expect(line).toHaveText(/^Next turn: Claude · \S+.* · \w+$/);
    const was = await line.textContent();

    await win.getByRole("button", { name: "AI, model and effort" }).click();
    // Before the first turn: then the fake AI's own list, with no real model, takes over.
    await win.locator(".model-list .model-row:not(.model-auto):not(.off):not(.active):not(.effort-row)").first().click();
    await expect(line).not.toHaveText(was!);
    const shown = (await line.textContent())!;
    await win.keyboard.press("Escape");

    const users = () => {
      const [id] = readdirSync(path.join(dataDir, "chats"));
      return readFileSync(path.join(dataDir, "chats", id!, "chat.jsonl"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as { type: string; text?: string; cli?: string; model?: string; effort?: string }).filter((r) => r.type === "user");
    };
    const box = page.getByPlaceholder("Message");
    await box.fill("from the phone");
    await page.getByRole("button", { name: "Send" }).click();
    await expect(page.getByText("Fake reply: from the phone")).toBeVisible();
    const ran = users().find((u) => u.text === "from the phone")!;
    expect(ran.model).toBeTruthy();
    expect(shown.toLowerCase()).toBe(`next turn: claude · ${ran.model} · ${ran.effort}`.toLowerCase());
    await expect(line).toHaveText(/^Next turn: Claude · /);
    expect(await box.evaluate((e) => getComputedStyle(e).fontSize)).toBe("16px");
    await box.fill("draft");
    for (const colorScheme of ["dark", "light"] as const) {
      await page.emulateMedia({ colorScheme });
      expect(await faintTexts(page)).toEqual([]);
      await shot(`chat-${colorScheme}`);
    }

    // A turn sent from Studio: the phone knows that it runs, and can stop it.
    await send("slow one");
    await expect(page.getByRole("button", { name: "Stop" })).toBeVisible();
    await expect(line).toHaveCount(0);
    await expect(page.locator(".tool").last()).toHaveText("shell echo slow");
    await shot("chat-running");
    await page.getByRole("button", { name: "Stop" }).click();
    await expect(line).toHaveText(/^Next turn: Claude · /);
    // Read again from the history: the same line, the name once (T-308).
    await page.reload();
    await page.locator("button.chat-row").first().click();
    await expect(page.locator(".tool").last()).toHaveText("shell echo slow");
    await shot("chat-history");

    // The "Other" field, and the lines of tools in a chat longer than the screen.
    await send("question please");
    await expect(page.getByPlaceholder("Other")).toBeVisible();
    expect(await page.getByPlaceholder("Other").evaluate((e) => getComputedStyle(e).fontSize)).toBe("16px");
    expect(await faintTexts(page)).toEqual([]);
    await shot("chat-question");
    await page.setViewportSize({ width: 390, height: 420 });
    expect(await page.locator(".tool").evaluateAll((els) => Math.min(...els.map((e) => e.getBoundingClientRect().height)))).toBeGreaterThan(14);
  });
});

test("the logo that cannot be loaded leaves its place empty (T-309)", async ({}, info) => {
  await withStudio(async (studio) => {
    const { page } = await openPhone(studio, PORT);
    const shot = camera(page, info);
    const places = () => page.locator("h1, header > *, .pair > *").evaluateAll((els) => els.map((e) => [e.tagName, e.getBoundingClientRect().toJSON()]));
    const look = async (name: string) => {
      await expect(page.locator("img")).toHaveJSProperty("complete", true);
      await shot(name);
      return places();
    };
    const unpair = async () => {
      await page.getByRole("button", { name: "Unpair this phone…" }).click();
      await page.getByRole("alertdialog").getByRole("button", { name: "Unpair", exact: true }).click();
      await expect(page.getByRole("heading", { name: "Pair with 5ilence" })).toBeVisible();
    };
    const token = await page.evaluate(() => localStorage.getItem("silence.remote.token")!);
    const home = await look("logo-home");
    await unpair();
    await expect(page.locator("img")).toBeVisible();
    const pair = await look("logo-pair");

    await page.route("**/icon-192.png", (r) => r.abort());
    await page.reload();
    await expect(page.locator("img")).toBeHidden();
    expect(await look("no-logo-pair")).toEqual(pair);
    await page.getByPlaceholder("Pairing link or code").fill(token);
    await page.getByRole("button", { name: "Pair", exact: true }).click();
    await expect(page.getByLabel("Connection: open")).toBeVisible();
    await expect(page.locator("img")).toBeHidden();
    expect(await look("no-logo-home")).toEqual(home);
  });
});
