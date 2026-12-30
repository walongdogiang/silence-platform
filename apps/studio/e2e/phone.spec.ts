// The phone end to end: Remote control in Studio (T-345), the phone web app that the real core serves (T-015.2), and what the
// phone may do with it. The port is not the real one (T-014).
import { existsSync, mkdirSync, readdirSync, readFileSync, rmdirSync, rmSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import path from "node:path";
import { _electron as electron, type Page } from "@playwright/test";
import { expect, launchStudio, more, openNewChat, studioDir, test, type Studio } from "./fixtures";
import { TEXT } from "../src/remote/text";
import { answerPhone, camera, CUT, english, faintTexts, looks, newJob, openPhone, pairedKey, refused, rpc, type Json } from "./phoneApp";

/** Not the real 47615: the user's own Studio may be listening there. */
const PORT = 47695;
const ENV = { SILENCE_REMOTE_PORT: String(PORT) };

async function withStudio(run: (studio: Studio) => Promise<void>, env: Record<string, string> = {}): Promise<void> {
  const studio = await launchStudio({ fakeAi: true, env: { ...ENV, ...env } });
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

const panel = (win: Page) => win.getByRole("dialog", { name: "Remote control" });
/** The panel of `win` in both looks. */
const panelShots = (win: Page, shot: (name: string) => Promise<void>) => async (name: string) => {
  for (const colorScheme of ["dark", "light"] as const) {
    await win.evaluate((theme) => void (document.documentElement.dataset.theme = theme), colorScheme);
    await shot(`panel-${name}-${colorScheme}`);
  }
};

test("one switch, Connect on the phone, Allow here: the phone is in, and comes back by itself (T-345)", async ({}, info) => {
  test.setTimeout(240_000);
  await withStudio(async (studio) => {
    const { win } = studio;
    const look = panelShots(win, camera(win, info));
    await more(win, /^Use from your phone/);
    const pop = panel(win);
    await expect(pop).toContainText("Use 5ilence from your phone.");
    await look("off");
    const onoff = pop.getByRole("switch", { name: "Remote control" });
    await onoff.click();
    // No Tailscale in this Studio: the address of this computer itself.
    await expect(pop.getByRole("img", { name: `QR code of http://127.0.0.1:${PORT}` })).toBeVisible();
    await look("pairing");
    const page = await get("/");
    expect(page.status).toBe(200);
    expect(page.body).toContain('<link rel="manifest"');
    expect(page.csp).toContain("default-src 'none'");
    await pop.getByRole("button", { name: "Cancel" }).click();
    await expect(pop).toContainText("No phone connected yet.");
    await look("none");

    // The panel is closed; the user writes in the chat when the phone asks. It opens, and Enter there allows nothing.
    await win.keyboard.press("Escape");
    await expect(pop).toHaveCount(0);
    await rpc(win, "remote.set", { pairing: true });
    await win.locator("textarea").first().click();
    const opened = studio.app.waitForEvent("window");
    await studio.app.evaluate(({ BrowserWindow }) => void new BrowserWindow({ width: 390, height: 844, useContentSize: true, webPreferences: { partition: "phone-connect" } }).loadURL("about:blank"));
    const phone = await opened;
    await phone.addInitScript(() => localStorage.setItem("silence.remote.lang", "en"));
    await phone.goto(`http://127.0.0.1:${PORT}/`);
    const seen = looks(phone, camera(phone, info));
    await seen("connect");
    await phone.getByRole("button", { name: "Connect", exact: true }).click();
    const number = (await phone.getByRole("status").textContent())!;
    expect(number).toMatch(/^\d\d$/);
    await seen("connect-number");
    await expect(pop.locator(".remote-number")).toHaveText(number);
    await expect(win.locator("textarea").first()).toBeFocused();
    await win.keyboard.press("Enter");
    await win.waitForTimeout(700);
    await expect(pop, "still asked").toContainText("Allow only if your phone shows this number.");
    await expect(pop).not.toContainText("It will replace");
    await look("ask");
    await pop.getByRole("button", { name: "Allow" }).click();
    await expect(phone.getByLabel("Connection: open")).toBeVisible();
    await expect(pop).toContainText("Phone · Connected");
    await look("connected");
    await phone.reload();
    await expect(phone.getByLabel("Connection: open"), "no Connect any more").toBeVisible();

    // Settings → Phone has the same panel, and what the phone may do.
    await win.keyboard.press("Escape");
    await win.getByRole("button", { name: "Settings", exact: true }).click();
    const dialog = win.getByRole("dialog", { name: "Settings" });
    await dialog.getByRole("button", { name: "Phone" }).click();
    const row = dialog.locator('[data-setting="phone-access"]');
    await expect(row).toContainText("Phone · Connected");
    await expect(dialog.getByText("Projects for the phone")).toBeVisible();
    await look("settings");

    // Another phone asks: one panel, here, and it says whom it replaces. The first stays until Allow.
    await row.getByRole("button", { name: "Connect another phone" }).click();
    await expect(row.getByRole("img", { name: /^QR code of/ })).toBeVisible();
    const { page: two } = await openPhone(studio, PORT);
    await expect(pop).toHaveCount(0);
    await expect(phone.getByRole("alert")).toContainText("another phone took its place");
    await seen("connect-replaced");
    await two.close();
    await expect(row).toContainText("Phone · Not connected right now");
    await row.getByRole("button", { name: "Disconnect" }).click();
    await expect(row).toContainText("No phone connected yet.");

    await row.getByRole("switch", { name: "Remote control" }).click();
    await expect(row).toContainText("Use 5ilence from your phone.");
    await expect(get("/")).rejects.toThrow();
  });
});

test("the panel says what Tailscale still needs, one thing at a time, and goes on by itself (T-345)", async ({}, info) => {
  test.setTimeout(240_000);
  const file = info.outputPath("tailscale.json");
  const address = "https://my-pc.tail1234.ts.net";
  const says = (v: Json) => writeFileSync(file, JSON.stringify(v));
  const did = () => (existsSync(`${file}.log`) ? readFileSync(`${file}.log`, "utf8").trim().split("\n") : []);
  says({ state: "missing" });
  await withStudio(async (studio) => {
    const { win, app } = studio;
    await app.evaluate(({ shell }) => {
      const g = globalThis as unknown as { opened: string[] };
      g.opened = [];
      shell.openExternal = async (url: string) => void g.opened.push(url);
    });
    const opened = () => app.evaluate(() => (globalThis as unknown as { opened: string[] }).opened);
    const look = panelShots(win, camera(win, info));
    await more(win, /^Use from your phone/);
    const pop = panel(win);
    const buttons = () => pop.locator(".remote-actions button").allTextContents();
    await pop.getByRole("switch", { name: "Remote control" }).click();
    await expect(pop).toContainText("Your phone reaches this computer through Tailscale.");
    expect(await buttons()).toEqual(["Get Tailscale"]);
    await look("missing");
    await pop.getByRole("button", { name: "Get Tailscale" }).click();
    await expect.poll(opened).toEqual(["https://tailscale.com/download"]);

    // Each next step shows without a click, a few seconds after the user did the last one in Tailscale.
    const step = async (v: Json, text: string, button: string, name: string) => {
      says(v);
      await expect(pop).toContainText(text, { timeout: 15_000 });
      expect(await buttons()).toEqual([button]);
      await look(name);
    };
    await step({ state: "signed_out" }, "Sign in to Tailscale once.", "Open Tailscale", "signed-out");
    await pop.getByRole("button", { name: "Open Tailscale" }).click();
    await expect.poll(did).toContain("open");
    await step({ state: "approval" }, "has to let this computer in first", "Open Tailscale", "approval");
    await step({ state: "https", url: "https://login.tailscale.com/f/serve?node=x" }, "Allow HTTPS in Tailscale once.", "Allow HTTPS", "https");
    await pop.getByRole("button", { name: "Allow HTTPS" }).click();
    await expect.poll(opened).toContain("https://login.tailscale.com/f/serve?node=x");
    await step({ state: "taken", address }, "serves something else", "Try again", "taken");
    await step({ state: "public", address }, "open to the internet (Funnel)", "Try again", "public");
    await step({ state: "error", error: "no service" }, "Tailscale does not answer: no service", "Try again", "error");

    says({ state: "ready", address, phone: false });
    await expect(pop.getByRole("img", { name: `QR code of ${address}` })).toBeVisible({ timeout: 15_000 });
    await expect(pop).toContainText("Your phone needs Tailscale too");
    await look("pairing-tailscale");

    // Ready, and later turned off by the user: only Turn on turns it on again.
    await pairedKey(win, PORT);
    await expect(pop).toContainText("iPhone · Not connected right now");
    says({ state: "off", address, phone: true, next: { state: "ready", address, phone: true }, ms: 1500 });
    await pop.press("Escape");
    await win.waitForTimeout(1200);
    await more(win, /^Use from your phone/);
    await expect(pop).toContainText("Tailscale is off");
    await expect(win.getByRole("img", { name: "Remote control: your phone cannot connect" })).toBeVisible();
    await look("net-off");
    expect(did()).not.toContain("connect");
    await pop.getByRole("button", { name: "Turn on" }).click();
    await expect(pop).toContainText("Turning on…");
    await expect(pop).toContainText("iPhone · Not connected right now");
    expect(did().filter((d) => d === "connect")).toHaveLength(1);

    // Another phone asks: whom it replaces. Deny leaves all as it is.
    await pop.getByRole("button", { name: "Connect another phone" }).click();
    await expect(pop).toContainText("Scan with your phone");
    const at = `http://127.0.0.1:${PORT}`;
    // Closed, the chat list away and a tool filling the window: it opens by itself all the same, and leaves the focus where it is (T-372.5).
    await pop.press("Escape");
    await expect(pop).toHaveCount(0);
    await win.keyboard.press("Control+B");
    await win.keyboard.press("Control+Shift+F");
    await win.getByRole("button", { name: "Fill the window" }).click();
    const typing = win.getByRole("textbox", { name: "Filter files" });
    await typing.focus();
    await fetch(`${at}/pair`, { method: "POST", headers: { "Content-Type": "application/json", Origin: at }, body: JSON.stringify({ key: "k".repeat(43), ask: true, device: "android" }) });
    await expect(pop).toContainText("Android phone wants to connect");
    await expect(pop.getByRole("button", { name: "Allow" })).toBeInViewport({ ratio: 1 });
    await expect(typing).toBeFocused();
    const button = (await win.locator("[data-show-chats]:visible").boundingBox())!;
    expect((await pop.boundingBox())!.y).toBeGreaterThan(button.y + button.height);
    await win.keyboard.press("Control+B");
    await win.keyboard.press("Control+J");
    await expect(pop.getByRole("button", { name: "Allow" })).toBeInViewport({ ratio: 1 });
    await expect(pop).toContainText("It will replace your iPhone.");
    await look("ask-replaces");
    await pop.getByRole("button", { name: "Deny" }).click();
    await pop.getByRole("button", { name: "Cancel" }).click();
    await expect(pop).toContainText("iPhone · Not connected right now");
    await pop.getByRole("switch", { name: "Remote control" }).click();
    await expect.poll(did).toContain("disconnect");
  }, { SILENCE_E2E_TAILSCALE: file });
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
    const token = await pairedKey(win, PORT);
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
    await expect(dialog.getByText("Projects for the phone")).toHaveCount(0);
    await dialog.getByRole("switch", { name: "Remote control" }).click();
    await dialog.getByRole("button", { name: /^Allow / }).click();
    const project = dialog.locator(".phone-projects li");
    await expect(project).toHaveCount(1);
    await expect(dialog.getByRole("button", { name: /^Allow / })).toHaveCount(0);
    const chats = dialog.getByRole("switch", { name: "Messages to chats" });
    await expect(chats, "allowing a project leaves it as it was").toBeChecked();
    const approve = dialog.getByRole("switch", { name: "Approve commands" });
    await expect(approve, "off until the user turns it on").not.toBeChecked();
    await approve.click();
    await expect(approve).toBeChecked();
    expect(await rpc(win, "phone.settings")).toMatchObject({ approve: true });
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
    const token = await pairedKey(win, PORT);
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
    await newJob(page);
    await expect(page.locator(".field strong")).toHaveText((await project.locator("strong").textContent()) ?? "");
    // The real core of a fake-AI run has no sandbox, and says so.
    await expect(page.getByText("The sandbox is not installed on the computer yet.")).toBeVisible();
    await page.getByRole("button", { name: "Back", exact: true }).click();
    await page.locator(".line .go").first().click();
    await expect(page.getByPlaceholder("Message")).toBeVisible();
    await page.getByRole("button", { name: "Back", exact: true }).click();
    await chats.click();
    await expect(chats).not.toBeChecked();
    await page.locator(".line .go").first().click();
    await expect(page.getByText("Messages from the phone to chats are off.")).toBeVisible();
    await expect(page.getByPlaceholder("Message")).toHaveCount(0);
    await camera(page, info)("chat-off");

    await dialog.getByRole("button", { name: /^Remove / }).click();
    await expect(project).toHaveCount(0);
    await rpc(win, "remote.set", { enabled: false });
  });
});

const minutesAgo = (n: number) => new Date(Date.now() - n * 60_000).toISOString();
/** One time for all: a millisecond between two chats would change their order in the list. */
const LONG_AGO = minutesAgo(200);
const chat = (id: string, over: Json) => ({ session_id: id, title: "", workspace: "shop", live: false, archived: false, updated_at: LONG_AGO, prs: [], ...over });
const pr = (number: number, over: Json = {}) => ({ url: `https://github.com/acme/shop/pull/${number}`, number, state: "open", draft: false, checks: "pass", ...over });

test("the home screen: what waits, then one list; an answer in one tap, Stop, Search, the look, Unpair (T-327.2)", async ({}, info) => {
  await withStudio(async (studio) => {
    let sessions = [
      chat("a", { title: "Fix the login redirect", live: true, state: "needs_you" }),
      chat("b", { title: "Checkout page with a name that is much longer than the phone is wide", live: true, state: "needs_you" }),
      chat("r", { title: "Add a reports page", live: true, state: "running" }),
      chat("d", { live: true, updated_at: minutesAgo(45), prs: [pr(1, { state: "merged" }), pr(2, { state: "merged" })] }),
      chat("e", { title: "Upgrade the libraries", live: true, prs: [pr(3)] }),
      chat("f", { title: "Try another font", live: true, prs: [pr(4, { state: "closed" })] }),
      chat("g", { title: "Write tests", live: true, prs: [pr(5, { draft: true })] }),
      chat("c", { title: "Add CSV export" }),
      chat("h", { first_message: "Why does the tray icon disappear after a…" }),
      chat("i", {}),
      chat("z", { title: "Put away", archived: true }),
    ];
    const question = { type: "question", request_id: "q", questions: [{ question: "Where should the login session be kept?", header: "Session", multiSelect: false, options: [{ label: "Local storage", description: "" }, { label: "Cookie", description: "", recommended: true }] }] };
    const long = `npm install zod @hookform/resolvers --save-exact --registry https://registry.npmjs.org && ${"echo done ".repeat(12)}`;
    let cards: Json[] = [
      { session_id: "a", event: { type: "permission", request_id: "p", name: "Bash", input: { command: long }, reason: "Installs packages from the network", risk: { level: "caution" } } },
      { session_id: "b", event: question },
    ];
    const states = () => ({ chats: sessions.filter((c) => c.live).map((c) => ({ session_id: c.session_id, state: (c as Json).state ?? "idle", ...((c as Json).ended ? { ended: (c as Json).ended } : {}) })), cards });
    const { page, calls } = await openPhone(studio, PORT, {
      answers: { "session.list": () => ({ sessions, external: [] }), "session.states": states, "job.list": { jobs: [] }, "job.projects": { projects: [{ id: "p", name: "shop" }] }, "session.answer": () => ((cards = cards.slice(0, 1)), (sessions = sessions.map((c) => (c.session_id === "b" ? { ...c, state: "running" } : c))), { ok: true }), "session.abort": { ok: true } },
    });
    const shot = camera(page, info);
    const look = looks(page, shot);
    const need = page.getByRole("region", { name: "Needs you" });

    // One card at a time: the whole command, and why it cannot be allowed from here yet.
    await expect(need).toContainText("Installs packages from the network");
    await expect(need.locator(".what")).toHaveText(long);
    await expect(need).toContainText("turn on Approve commands in Studio");
    await expect(need.locator(".actions button")).toHaveText(["Deny", "Open chat"]);
    await look("home");
    await need.getByRole("button", { name: "1 of 2. Next" }).click();
    await expect(need).toContainText("Where should the login session be kept?");
    // What the AI advises stands first.
    await expect(need.locator(".actions button")).toHaveText(["Cookie", "Local storage", "Other…"]);
    await look("home-question");
    await need.getByRole("button", { name: "Cookie" }).click();
    await expect(need).toContainText("Installs packages from the network");
    await expect(need.getByRole("button", { name: /Next/ })).toHaveCount(0);
    expect(calls.find((c) => c.method === "session.answer")!.params).toEqual({ session_id: "b", request_id: "q", answers: { "Where should the login session be kept?": "Cookie" } });

    // The list: those that wait or run first, then the rest; pull requests on the right.
    const names = page.locator(".line .name");
    await expect(names.first()).toHaveText("Fix the login redirect");
    await expect(names.nth(2)).toHaveText("Add a reports page");
    const row = (name: RegExp) => page.locator(".line", { hasText: name });
    await expect(row(/reports/).getByRole("img", { name: "Working" })).toBeVisible();
    await expect(row(/Untitled chat/)).toContainText("45 minutes ago");
    for (const [name, label] of [[/Untitled chat/, "Merged pull request #2, 2 in all"], [/Upgrade/, "Open pull request #3"], [/font/, "Closed pull request #4"], [/tests/, "Draft pull request #5"]] as const) await expect(row(name).getByRole("img", { name: label })).toBeVisible();
    // One under the other at the right edge.
    expect(new Set(await page.locator(".line .pr").evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().right)))).size).toBe(1);
    await expect(page.getByText("Put away")).toHaveCount(0);
    await page.getByRole("button", { name: "Stop Add a reports page" }).click();
    expect(calls.find((c) => c.method === "session.abort")!.params).toEqual({ session_id: "r" });

    // It ends while the phone looks: new until it is opened.
    sessions = sessions.map((c) => (c.session_id === "r" ? { ...c, state: "idle", ended: { at: new Date().toISOString(), outcome: "failed" } } : c));
    await expect(row(/reports/).getByRole("img", { name: "Failed" })).toBeVisible({ timeout: 15_000 });
    cards = [];
    sessions = sessions.map((c) => ({ ...c, state: "idle" }));
    await expect(page.getByRole("heading", { name: "Nothing waits for you" })).toBeVisible({ timeout: 15_000 });
    await look("home-calm");

    const closed = page.locator("details", { hasText: "Earlier chats" });
    await expect(closed.locator("summary")).toContainText("3");
    await expect(page.getByText("Add CSV export")).toBeHidden();
    await closed.locator("summary").click();
    await expect(closed.locator(".closed-row")).toHaveText([/^Add CSV exportshop · 3 hours ago$/, /^Why does the tray icon/]);
    await expect(page.getByText("1 more is not shown. See it in Studio.")).toBeVisible();
    await page.getByRole("button", { name: "Search" }).click();
    await page.getByPlaceholder("Find by name").fill("FONT");
    await expect(names).toHaveText(["Try another font"]);
    await page.getByRole("button", { name: "Close search" }).click();
    await expect(names).toHaveCount(7);

    // What is typed here stays while the user looks at something else; then it is the goal of a background job.
    await page.getByPlaceholder("Start a chat…").fill("Add a");
    await page.getByRole("button", { name: "Settings" }).click();
    await page.getByRole("button", { name: "Back", exact: true }).click();
    await expect(page.getByPlaceholder("Start a chat…")).toHaveValue("Add a");
    await page.getByPlaceholder("Start a chat…").fill("Add a dark mode");
    expect(await page.getByPlaceholder("Start a chat…").evaluate((e) => getComputedStyle(e).fontSize)).toBe("16px");
    await newJob(page);
    await expect(page.getByRole("heading", { name: "New job" })).toBeVisible();
    await page.getByRole("button", { name: "Back", exact: true }).click();

    // The look follows the phone until one is chosen, and the bar above the page follows the look (T-310).
    const bar = () => page.evaluate(() => [document.querySelector('meta[name="theme-color"]')!.getAttribute("content"), getComputedStyle(document.body).backgroundColor]);
    await page.emulateMedia({ colorScheme: "light" });
    expect(await bar()).toEqual(["#ffffff", "rgb(255, 255, 255)"]);
    await page.getByRole("button", { name: "Settings" }).click();
    await page.getByRole("button", { name: "Dark" }).click();
    expect(await bar()).toEqual(["#151515", "rgb(21, 21, 21)"]);
    await page.reload();
    await expect(page.getByLabel("Connection: open")).toBeVisible();
    expect(await bar()).toEqual(["#151515", "rgb(21, 21, 21)"]);
    await page.evaluate(() => localStorage.removeItem("silence.remote.look"));
    await page.reload();
    await page.getByRole("button", { name: "Settings" }).click();
    await page.getByText("What this phone may do").click();
    await expect(page.getByText("Send messages, answer questions, stop chats and jobs.")).toBeVisible();
    await look("settings");
    await expect(page.getByRole("button", { name: "Light" })).toHaveAttribute("aria-pressed", "true"); // it was dark when this page opened

    // Unpair asks first; it also works while the computer cannot be reached.
    const paired = () => page.evaluate(() => localStorage.getItem("silence.remote.key") !== null);
    await page.getByRole("button", { name: "Unpair this phone…" }).click();
    const sure = page.getByRole("alertdialog", { name: "Unpair this phone?" });
    await expect(sure).toContainText("To use it again, connect it anew from Remote control on the computer.");
    await look("unpair");
    await sure.getByRole("button", { name: "Cancel" }).click();
    await expect(sure).toHaveCount(0);
    expect(await paired()).toBe(true);
    await page.getByRole("button", { name: "Back", exact: true }).click();
    await rpc(studio.win, "remote.set", { enabled: false });
    await expect(page.getByText(/Not connected\. Retrying… Last seen at \d\d:\d\d/)).toBeVisible();
    // Between two tries, for who does not want to wait (T-349).
    await expect(page.getByRole("button", { name: "Connect now" })).toBeVisible();
    await expect(page.getByText("Offline")).toBeVisible();
    await expect(page.getByRole("button", { name: "New chat" })).toBeDisabled();
    await look("offline");
    await page.getByRole("button", { name: "Settings" }).click();
    await page.getByRole("button", { name: "Unpair this phone…" }).click();
    await sure.getByRole("button", { name: "Unpair", exact: true }).click();
    await expect(page.getByRole("button", { name: "Connect", exact: true })).toBeVisible();
    expect(await paired()).toBe(false);
  });
});

test("the chat screen says when the next message makes the AI read a long chat again (T-387)", async ({}, info) => {
  await withStudio(async (studio) => {
    const { win, send } = studio;
    await openNewChat(win);
    await send("cached one");
    await expect(win.getByText("Fake reply: cached one", { exact: true })).toBeVisible();
    await expect(win.getByRole("button", { name: "Stop" })).toHaveCount(0);
    const { page } = await openPhone(studio, PORT);
    await page.locator(".line .go").first().click();
    const line = page.getByText("The model changed: Claude will read about 208K tokens again with your next message.");
    await expect(page.getByText(/^Next turn: Claude/)).toBeVisible();
    // The chat ran on Opus, which the fake AI does not have: Studio goes on with the default model.
    await expect(line).toBeVisible();
    await camera(page, info)("chat-reread");
    await send("cached two");
    await expect(page.getByText("Fake reply: cached two")).toBeVisible();
    await expect(page.getByText(/^Next turn: Claude/)).toBeVisible();
    await expect(line).toHaveCount(0);
  });
});

test("the chat screen names what the next turn runs on, and it runs on that (T-191)", async ({}, info) => {
  await withStudio(async (studio) => {
    const { win, send, dataDir } = studio;
    await openNewChat(win);
    const { page } = await openPhone(studio, PORT);
    const shot = camera(page, info);
    await page.emulateMedia({ colorScheme: "dark" });
    await page.locator(".line .go").first().click();
    const line = page.locator(".next-turn");
    await expect(line).toHaveText(/^Next turn: Claude · \S+.* · \w+$/);
    const was = await line.textContent();

    await win.getByRole("button", { name: "AI, model and effort" }).click();
    // Before the first turn: then the fake AI's own list, with no real model, takes over.
    await win.locator(".model-list .model-row:not(.model-auto):not(.off):not(.active):not(.effort-row)").first().click();
    await expect(line).not.toHaveText(was!);
    const shown = (await line.textContent())!;
    await win.keyboard.press("Escape");

    // Read while the core writes it: a line without its end is not there yet, and `expect.poll` gives up when this throws (T-324).
    const users = () => {
      const [id] = readdirSync(path.join(dataDir, "chats"));
      const log = path.join(dataDir, "chats", id ?? "", "chat.jsonl");
      if (!existsSync(log)) return [];
      return readFileSync(log, "utf8").split("\n").slice(0, -1).filter(Boolean).map((l) => JSON.parse(l) as { type: string; text?: string; cli?: string; model?: string; effort?: string }).filter((r) => r.type === "user");
    };
    const box = page.getByPlaceholder("Message");
    await box.fill("from the phone");
    await page.getByRole("button", { name: "Send" }).click();
    await expect(page.getByText("Fake reply: from the phone")).toBeVisible();
    // The log is written behind the reply: a busy disk is later than the screen.
    const sent = () => users().find((u) => u.text === "from the phone");
    await expect.poll(sent).toBeTruthy();
    const ran = sent()!;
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
    // What runs now stands below; the steps are one line until it is opened.
    await expect(page.locator(".now")).toHaveText("shell echo slow");
    await expect(page.locator(".tool").last()).toBeHidden();
    await page.locator(".steps summary").last().click();
    await expect(page.locator(".tool").last()).toHaveText("shell echo slow");
    // A tap where Send stood does not stop the turn: with something typed both are there.
    await box.fill("and then");
    await expect(page.getByRole("button", { name: "Send" })).toBeEnabled();
    await shot("chat-running");
    await page.getByRole("button", { name: "Stop" }).click();
    await expect(line).toHaveText(/^Next turn: Claude · /);
    // Read again from the history: the same line, the name once (T-308).
    await page.reload();
    await page.locator(".line .go").first().click();
    await page.locator(".steps summary").last().click();
    await expect(page.locator(".tool").last()).toHaveText("shell echo slow");
    await shot("chat-history");

    // The "Other" field, and the lines of tools in a chat longer than the screen.
    await send("question please");
    await expect(page.getByPlaceholder("Other")).toBeVisible();
    expect(await page.getByPlaceholder("Other").evaluate((e) => getComputedStyle(e).fontSize)).toBe("16px");
    expect(await faintTexts(page)).toEqual([]);
    await shot("chat-question");
    await page.setViewportSize({ width: 390, height: 420 });
    for (const d of await page.locator(".steps").all()) await d.evaluate((e) => ((e as HTMLDetailsElement).open = true));
    expect(await page.locator(".tool").evaluateAll((els) => Math.min(...els.map((e) => e.getBoundingClientRect().height)))).toBeGreaterThan(14);
  });
});

for (const lang of ["en", "vi"] as const)
  test(`Connect on the phone: each no, a lost answer, Cancel, and an iPhone's browser, in ${lang} (T-345)`, async ({}, info) => {
    test.setTimeout(240_000);
    const say = (k: keyof typeof TEXT) => TEXT[k][lang === "vi" ? 1 : 0];
    await withStudio(async (studio) => {
      const { win } = studio;
      const { page } = await openPhone(studio, PORT, { lang });
      const look = looks(page, camera(page, info));
      const connect = page.getByRole("button", { name: say("pair.do"), exact: true });
      const alert = page.getByRole("alert");
      const open = page.getByLabel(say("conn.open"));

      // Disconnected on the computer.
      await rpc(win, "remote.set", { unpair: true });
      await expect(alert).toHaveText(say("pair.refused"));
      await look(`${lang}-refused`);
      await connect.click();
      await expect(alert).toHaveText(say("pair.closed"));
      await look(`${lang}-closed`);

      await rpc(win, "remote.set", { pairing: true });
      await connect.click();
      const shown = page.getByRole("status");
      await expect(shown).toHaveText(/^\d\d$/);
      await look(`${lang}-number`);
      const number = await shown.textContent();
      // The page is loaded again: the same question.
      await page.reload();
      await expect(shown).toHaveText(number!);
      expect(String(await answerPhone(win, false))).toBe(number);
      await expect(alert).toHaveText(say("pair.denied"));
      await look(`${lang}-denied`);

      // Cancel gives the place free; a page that asks meanwhile is told to wait.
      await connect.click();
      await expect(shown).toBeVisible();
      const at = `http://127.0.0.1:${PORT}`;
      const other = async (body: Json) => (await fetch(`${at}/pair`, { method: "POST", headers: { "Content-Type": "application/json", Origin: at }, body: JSON.stringify({ key: "o".repeat(43), ...body }) })).json() as Promise<Json>;
      expect(await other({ ask: true })).toEqual({ reason: "busy" });
      await page.getByRole("button", { name: lang === "vi" ? "Huỷ" : "Cancel", exact: true }).click();
      await expect(connect).toBeVisible();
      await expect.poll(async () => (await other({ ask: true })).number).toBeTruthy();
      await connect.click();
      await expect(alert).toHaveText(say("pair.busy"));
      await look(`${lang}-busy`);
      await other({ cancel: true });

      await page.route("**/pair", (r) => r.fulfill({ status: 403, json: { reason: "expired" } }), { times: 1 });
      await connect.click();
      await expect(alert).toHaveText(say("pair.expired"));
      await look(`${lang}-expired`);
      // The computer does not answer; then its yes gets lost: the next try hears it.
      await page.route("**/pair", (r) => r.abort());
      await connect.click();
      await expect(alert).toHaveText(say("pair.noAnswer"));
      await look(`${lang}-no-answer`);
      await page.unroute("**/pair");
      await connect.click();
      await expect(shown).toBeVisible();
      await page.route("**/pair", (r) => r.abort(), { times: 2 });
      await answerPhone(win);
      await expect(open).toBeVisible({ timeout: 15_000 });
      expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toMatch(/silence\.remote\.(asking|refused|pairing|token)/);

      // A phone from before codes ended is told the same way.
      await page.evaluate(() => (localStorage.removeItem("silence.remote.key"), localStorage.setItem("silence.remote.token", "t".repeat(43))));
      await page.reload();
      await expect(alert).toHaveText(say("pair.refused"));

      // An iPhone's browser: the app belongs on the home screen, but this page can be used too.
      await page.evaluate(() => (localStorage.removeItem("silence.remote.refused")));
      await page.addInitScript(() => Object.defineProperty(navigator, "userAgent", { value: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Safari/604.1" }));
      await page.reload();
      await expect(page.getByRole("heading", { name: say("pair.homeTitle") })).toBeVisible();
      await look(`${lang}-iphone`);
      await page.getByRole("button", { name: say("pair.here") }).click();
      await look(`${lang}-connect`);
      await rpc(win, "remote.set", { pairing: true });
      await connect.click();
      await answerPhone(win);
      await expect(open).toBeVisible();
      await page.getByRole("button", { name: say("home.settings") }).click();
      await page.getByText(say("set.vpn")).click();
      await expect(page.getByText(say("set.vpnHow"))).toBeVisible();
      await look(`${lang}-vpn`);
    });
  });

test("a phone app nobody looks at lets go of the connection, and has it again once it is looked at (T-349)", async () => {
  test.setTimeout(150_000); // half a minute of it is the wait itself
  await withStudio(async (studio) => {
    const { page } = await openPhone(studio, PORT);
    const there = async () => (await rpc<{ connected?: boolean }>(studio.win, "remote.status")).connected === true;
    const show = (state: "visible" | "hidden") =>
      page.evaluate((s) => {
        Object.defineProperty(document, "visibilityState", { configurable: true, get: () => s });
        document.dispatchEvent(new Event("visibilitychange"));
      }, state);
    expect(await there()).toBe(true);
    await show("hidden");
    await expect.poll(there, { timeout: 45_000 }).toBe(false);
    // It does not come back by itself.
    await new Promise((r) => setTimeout(r, 3_000));
    expect(await there()).toBe(false);
    await show("visible");
    await expect(page.getByLabel("Connection: open")).toBeVisible();
    expect(await there()).toBe(true);
  });
});

test("the logo that cannot be loaded leaves its place empty (T-309)", async ({}, info) => {
  await withStudio(async (studio) => {
    const { page } = await openPhone(studio, PORT);
    const shot = camera(page, info);
    const places = () => page.locator(".pair > *").evaluateAll((els) => els.map((e) => [e.tagName, e.getBoundingClientRect().toJSON()]));
    const look = async (name: string) => {
      await expect(page.locator("img")).toHaveJSProperty("complete", true);
      await shot(name);
      return places();
    };
    const unpair = async () => {
      await page.getByRole("button", { name: "Settings" }).click();
      await page.getByRole("button", { name: "Unpair this phone…" }).click();
      await page.getByRole("alertdialog").getByRole("button", { name: "Unpair", exact: true }).click();
      await expect(page.getByRole("heading", { name: "5ilence" })).toBeVisible();
    };
    await unpair();
    await expect(page.locator("img")).toBeVisible();
    const pair = await look("logo-pair");

    await page.route("**/icon-192.png", (r) => r.abort());
    await page.reload();
    await expect(page.locator("img")).toBeHidden();
    expect(await look("no-logo-pair")).toEqual(pair);
    await rpc(studio.win, "remote.set", { pairing: true });
    await page.getByRole("button", { name: "Connect", exact: true }).click();
    await answerPhone(studio.win);
    await expect(page.getByLabel("Connection: open")).toBeVisible();
  });
});

test("a step that waits: Allow or Deny with one tap, on the home screen and in the chat (T-327.4)", async ({}, info) => {
  await withStudio(async (studio) => {
    const session = chat("a", { title: "Fix the login redirect", live: true, state: "needs_you" });
    const step = (id: string, over: Json) => ({ type: "permission", request_id: id, name: "Bash", input: { command: "npm install zod" }, reason: "Installs packages from the network", risk: { level: "caution" }, ...over });
    let cards = [step("p1", { folder: "packages/web" }), step("p2", { input: { command: "git push -u origin fix/login" }, reason: "Git over the network" }), step("p3", { name: "Edit", input: { path: "src/login.ts" }, edit_path: "src/login.ts", reason: "Outside the project", computer: "edit" })];
    let approve = true;
    let refuse = "";
    const { page, calls } = await openPhone(studio, PORT, {
      answers: {
        "core.info": () => ({ version: "0", chats: true, approve }),
        "session.list": { sessions: [session], external: [] },
        "session.states": () => ({ chats: [{ session_id: "a", state: "needs_you" }], cards: cards.map((event) => ({ session_id: "a", event })) }),
        "job.list": { jobs: [] },
        "session.create": { session_id: "a", reopened: true },
        "session.history": () => ({ records: [{ type: "user", turn: 1, text: "Fix it" }], running: true, questions: [], permissions: cards }),
        "session.permission": (p: Json) => {
          if (refuse) return refused(refuse);
          const there = cards.some((c) => c.request_id === p.request_id);
          cards = cards.filter((c) => c.request_id !== p.request_id);
          return { ok: there };
        },
      },
    });
    const look = looks(page, camera(page, info));
    const need = page.getByRole("region", { name: "Needs you" });
    const buttons = need.locator(".actions button");
    const said = () => calls.filter((c) => c.method === "session.permission").map((c) => c.params);

    await expect(need.locator(".what")).toHaveText("npm install zod");
    await expect(need).toContainText("In the folder packages/web");
    await expect(buttons).toHaveText(["Allow", "Deny", "Open chat"]);
    await expect(need.getByRole("button", { name: "Allow" })).toBeEnabled();
    await look("approve-home");
    await need.getByRole("button", { name: "Allow", exact: true }).click();
    await expect(need.locator(".what")).toHaveText("git push -u origin fix/login");
    expect(said()).toEqual([{ session_id: "a", request_id: "p1", decision: "allow_once" }]);

    // The core says no: the card stays, with the reason.
    refuse = "approve_off";
    await need.getByRole("button", { name: "Allow", exact: true }).click();
    await expect(need.getByRole("alert")).toContainText("Allowing steps from the phone is off.");
    await expect(need.getByRole("button", { name: "Deny" })).toBeEnabled();
    refuse = "";
    await need.getByRole("button", { name: "Open chat" }).click();

    // The same in the chat; what only the computer may allow can still be refused.
    const steps = page.getByRole("region", { name: "Waiting for approval" });
    await expect(steps).toHaveCount(2);
    await expect(steps.nth(1)).toContainText("cannot show for sure what it changes");
    await expect(steps.nth(1).getByRole("button")).toHaveText(["Deny"]);
    await expect(steps.nth(0).getByRole("button", { name: "Allow" })).toBeEnabled();
    expect((await steps.nth(0).boundingBox())!.width, "cards of one width").toBe((await steps.nth(1).boundingBox())!.width);
    await look("approve-chat");
    await steps.first().getByRole("button", { name: "Deny" }).click();
    await expect(steps).toHaveCount(1);
    expect(said().at(-1)).toEqual({ session_id: "a", request_id: "p2", decision: "deny" });
    // Answered on the computer a moment before the tap.
    await page.getByRole("button", { name: "Back", exact: true }).click();
    await expect(need).toContainText("Outside the project");
    cards = [];
    await need.getByRole("button", { name: "Deny" }).click();
    await expect(page.getByText("Your tap changed nothing.")).toBeVisible();
    approve = false;
    await page.getByRole("button", { name: "Settings" }).click();
    await page.getByText("What this phone may do").click();
    await expect(page.locator(".rights")).toContainText("allowing them is off");
  });
});

test("Vietnamese: every page speaks it, the choice stays, and English is one tap away (T-327.3)", async ({}, info) => {
  test.slow(); // every page, twice (dark and light)
  await withStudio(async (studio) => {
    const sessions = [
      chat("a", { title: "Sửa chuyển hướng sau đăng nhập", live: true, state: "needs_you" }),
      chat("b", { title: "Trang thanh toán", live: true, state: "needs_you" }),
      chat("r", { title: "Thêm trang báo cáo", live: true, state: "running" }),
      chat("e", { live: true, prs: [pr(3), pr(4)] }),
      chat("c", { title: "Xuất CSV" }),
      chat("i", {}),
    ];
    const step = { type: "permission", request_id: "p", name: "Bash", input: { command: "npm install zod" }, folder: "packages/web", reason: "Cài package", risk: { level: "caution", code: "PKG_INSTALL" } };
    const question = { type: "question", request_id: "q", questions: [{ question: "Lưu phiên đăng nhập ở đâu?", header: "Phiên", multiSelect: false, options: [{ label: "Cookie", description: "", recommended: true }, { label: "Local storage", description: "" }] }] };
    const file = { path: "src/export.ts", change: "modified", added: 2, removed: 1 };
    const job = {
      id: "j", project: "shop", title: "Thêm nút xuất CSV", goal: "Thêm nút xuất CSV", state: "stopped", reason: "user", step: "cleaning", created_at: minutesAgo(90), ended_at: minutesAgo(18), refused: 1,
      criteria: [{ text: "pnpm test chạy đạt", met: true }], checks: { state: "passed", stale: true, changed: ["snap.txt"], results: [{ command: "pnpm test", ok: true, ms: 41_000, output: "" }] },
      result: { finished: false, ignored: [], total: 1, files: [file] },
    };
    const { page } = await openPhone(studio, PORT, {
      lang: "vi",
      answers: {
        "core.info": { version: "0", chats: true, approve: true },
        "session.list": { sessions, external: [] },
        "session.states": { chats: sessions.filter((c) => c.live).map((c) => ({ session_id: c.session_id, state: (c as Json).state ?? "idle" })), cards: [{ session_id: "a", event: step }, { session_id: "b", event: question }] },
        "session.create": { session_id: "a", reopened: true },
        "session.history": { records: [{ type: "user", turn: 1, text: "Sửa giúp tôi" }, { type: "tool", turn: 1, name: "shell", summary: "shell npm test", ok: false }, { type: "tool", turn: 1, name: "read", summary: "read a.ts", ok: true }, { type: "assistant", turn: 1, text: "Đã sửa xong." }], running: true, questions: [question], permissions: [step], next: { cli: "claude", model: "opus", effort: "high" } },
        "job.list": { jobs: [{ ...job, checks: "passed", result: { finished: false, files: 1 } }] },
        "job.get": { job, events: [{ ts: minutesAgo(80), kind: "step", text: "working" }, { ts: minutesAgo(70), kind: "refused", text: "git push" }], watch: [{ path: "src/export.ts", why: "runs" }], allowed: true },
        "job.projects": { projects: [{ id: "p", name: "shop", model: "opus", effort: "high" }] },
        "job.check": { ready: false, problems: ["busy", "ai_signed_out"], uncommitted: 2, checks: "none", job: "j", start: { branch: "main", title: "Trang giỏ hàng", on_github: false } },
      },
    });
    const look = looks(page, camera(page, info));
    const check = async (name: string) => {
      expect(await english(page), name).toEqual([]);
      await look(name);
    };
    const back = () => page.getByRole("button", { name: "Quay lại", exact: true }).click();
    const need = page.getByRole("region", { name: "Cần bạn" });
    await expect(need.locator("h3")).toHaveText("Cài package");
    await expect(need.locator(".actions button")).toHaveText(["Cho phép", "Từ chối", "Mở chat"]);
    await expect(page.locator(".line", { hasText: "Chat chưa có tên" })).toContainText("3 giờ trước");
    await page.getByText("Chat trước đây").click();
    await check("vi-home");
    await need.getByRole("button", { name: "1 trên 2. Xem việc kế" }).click();
    await check("vi-home-question");

    await page.locator(".line .go", { hasText: "Sửa chuyển hướng" }).click();
    await page.locator(".steps summary").click();
    await expect(page.locator(".steps summary")).toHaveText("2 bước, 1 bước lỗi");
    await check("vi-chat");
    await back();
    await page.locator(".line .go", { hasText: "Thêm nút xuất CSV" }).click();
    await expect(page.locator(".job-meta")).toContainText("Đã dừng");
    await expect(page.locator(".job-meta")).toContainText("mất 1 giờ 12 phút");
    for (const d of await page.locator("details").all()) await d.evaluate((e) => ((e as HTMLDetailsElement).open = true));
    await check("vi-job");
    await back();
    await page.getByPlaceholder("Bắt đầu chat mới…").fill("Thêm nút xuất CSV");
    await expect(page.getByText("Làm trên file thật của bạn")).toBeVisible();
    await check("vi-new-chat");
    await page.getByRole("button", { name: "Giao làm việc nền" }).click();
    await expect(page.getByText("Một việc nền khác đang chạy")).toBeVisible();
    await check("vi-job-form");
    await back();

    // The language: at once, on the page that is open, and after the app is opened again.
    await page.getByRole("button", { name: "Cài đặt" }).click();
    await page.getByText("Điện thoại này được làm gì").click();
    await page.getByRole("button", { name: "Bỏ ghép điện thoại này…" }).click();
    await check("vi-settings");
    await page.getByRole("button", { name: "English" }).click();
    await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible();
    await expect(page.getByRole("alertdialog", { name: "Unpair this phone?" }), "what was open stays open").toBeVisible();
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    await page.reload();
    await expect(page.getByRole("region", { name: "Needs you" }).locator("h3")).toHaveText("Install a package");
    await page.getByRole("button", { name: "Settings" }).click();
    await page.getByRole("button", { name: "Tiếng Việt" }).click();
    await expect(page.getByRole("button", { name: "Tiếng Việt" })).toHaveAttribute("aria-pressed", "true");
    // The worker that writes the notices is told too.
    await expect.poll(() => page.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).map((r) => new URL((r.installing ?? r.waiting ?? r.active)!.scriptURL).search))).toEqual(["?lang=vi"]);
    await back();
    await rpc(studio.win, "remote.set", { enabled: false });
    await expect(page.getByText(/Chưa nối được, đang thử lại… Thấy máy lần cuối lúc \d\d:\d\d/)).toBeVisible();
    await check("vi-offline");
    await page.getByRole("button", { name: "Cài đặt" }).click();
    await page.getByRole("button", { name: "Bỏ ghép điện thoại này…" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Bỏ ghép", exact: true }).click();
    await expect(page.getByRole("button", { name: "Kết nối", exact: true })).toBeVisible();
    await check("vi-pair");
  });
});

test("a chat begun on the phone runs and stands in the open Studio; an earlier one is opened again by a message (T-327.5)", async ({}, info) => {
  test.setTimeout(150_000);
  await withStudio(async (studio) => {
    const { win, repo, dataDir, profileDir, env } = studio;
    const { page, calls, answers } = await openPhone(studio, PORT);
    let look = looks(page, camera(page, info));
    const box = page.getByPlaceholder("Start a chat…");
    const send = page.getByRole("button", { name: "New chat" });
    const orders = () => calls.filter((c) => c.method === "session.new").map((c) => c.params);
    const back = () => page.getByRole("button", { name: "Back", exact: true }).click();
    const inStudio = (w: Page, title: string) => w.locator("aside.history-panel .history-item").filter({ hasText: title });

    // No project yet: said above the box, and gone once Studio allows one.
    await box.click();
    await expect(page.getByText("No project is allowed yet")).toBeVisible();
    await box.fill("Write the release notes");
    await expect(send).toBeDisabled();
    await look("new-none");
    await rpc(win, "phone.set", { allow: repo });
    await expect(page.locator(".new-chat strong")).toHaveText("repo", { timeout: 15_000 });
    await expect(page.getByText("Works on your real files, in Auto")).toBeVisible();
    for (const b of await page.locator(".new-chat-where button, .composer .round, .new-chat-where select").all()) expect((await b.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await look("new-ready");

    await send.click();
    await expect(page.getByText("Fake reply: Write the release notes")).toBeVisible();
    await expect(page.getByRole("heading", { name: "Write the release notes" })).toBeVisible();
    await expect(inStudio(win, "Write the release notes")).toBeVisible();
    await win.screenshot({ path: info.outputPath("studio-sidebar.png"), animations: "disabled" });
    await inStudio(win, "Write the release notes").first().click();
    await expect(win.getByText("Fake reply: Write the release notes")).toBeVisible();
    await look("new-chat");
    const id = readdirSync(path.join(dataDir, "chats")).find((c) => readFileSync(path.join(dataDir, "chats", c, "chat.jsonl"), "utf8").includes("Write the release notes"))!;
    await back();
    await expect(box).toHaveValue("");

    // The core says no: why, and the text is still there.
    answers["session.new"] = refused("config_unapproved");
    await box.fill("Second thing");
    await send.click();
    await expect(page.getByRole("alert")).toContainText("AI configuration was not approved yet");
    await look("new-refused");
    // The connection is cut: the same order goes out again by itself, and there is one chat.
    answers["session.new"] = CUT;
    await send.click();
    await expect(page.getByText("The connection was lost. This is sent again as soon as it is back.")).toBeVisible();
    await expect.poll(() => orders().length).toBeGreaterThan(2);
    delete answers["session.new"];
    await expect(page.getByText("Fake reply: Second thing")).toBeVisible({ timeout: 30_000 });
    const [, refusedOne, ...same] = orders();
    expect(same[0]!.request_id).not.toBe(refusedOne!.request_id);
    expect(new Set(same.map((o) => o.request_id)).size).toBe(1);
    await expect(inStudio(win, "Second thing")).toHaveCount(1);
    await back();
    // The app was closed before the answer came: nothing goes out by itself.
    answers["session.new"] = () => new Promise(() => undefined);
    await box.fill("Third thing");
    await send.click();
    await expect(page.getByText("Starting the chat…")).toBeVisible();
    await look("new-sending");
    await page.reload();
    await expect(page.getByText(/This may not have been sent/)).toBeVisible();
    await look("new-unsure");
    // There, but its first message could not go out: the page has the text and the reason.
    answers["session.new"] = { session_id: id, sent: false, message: "x", code: "folder_gone" };
    await page.getByRole("button", { name: "Send again" }).click();
    await expect(page.getByPlaceholder("Message")).toHaveValue("Third thing");
    await expect(page.getByText("The project's folder is not there any more.")).toBeVisible();
    await look("new-not-sent");

    // Studio starts again: the chat is not open there, and a message from the phone opens it.
    await studio.app.close();
    const app = await electron.launch({ args: [studioDir, `--user-data-dir=${profileDir}`], env });
    try {
      const again = await app.firstWindow();
      const second = await openPhone({ ...studio, app, win: again }, PORT);
      const p2 = second.page;
      look = looks(p2, camera(p2, info));
      await p2.locator("details", { hasText: "Earlier chats" }).locator("summary").click();
      const row = p2.locator(".closed-row", { hasText: "Second thing" });
      expect((await row.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      await look("closed-list");
      await row.click();
      await expect(p2.getByText("Fake reply: Second thing")).toBeVisible();
      await expect(p2.getByText("Not open on the computer. A message opens it again, in Auto.")).toBeVisible();
      await look("closed-chat");
      await p2.getByPlaceholder("Message").fill("go on");
      await p2.getByRole("button", { name: "Send" }).click();
      await expect(p2.getByText("Fake reply: go on")).toBeVisible();
      await expect(p2.getByText("Not open on the computer")).toHaveCount(0);
      await look("closed-chat-open");
      await p2.getByRole("button", { name: "Back", exact: true }).click();
      await expect(p2.locator(".line .name", { hasText: "Second thing" })).toBeVisible();
      await p2.reload();
      await expect(p2.locator(".line .name", { hasText: "Second thing" })).toBeVisible();

      // Not allowed any more: it can be read nowhere and written nowhere from here, and says why.
      const { projects } = await rpc<{ projects: Array<{ id: string }> }>(again, "phone.settings");
      await rpc(again, "phone.set", { remove: projects[0]!.id });
      await p2.locator("details", { hasText: "Earlier chats" }).locator("summary").click();
      await p2.locator(".closed-row", { hasText: "Write the release notes" }).click();
      await expect(p2.getByText("This project may not be used from the phone.")).toBeVisible();
      await expect(p2.getByPlaceholder("Message")).toHaveCount(0);
      await look("closed-not-allowed");
      await rpc(again, "remote.set", { enabled: false });
    } finally {
      await app.close().catch(() => undefined);
    }
  });
});
