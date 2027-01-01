// Signing in with the real agy, by hand only (T-422): choose an account in the browser that opens. It works in temp folders; no account of
// 5ilence or of the terminal changes. Run: `$env:SILENCE_LIVE_AGY = 1; pnpm --filter @silence/core exec vitest run src/accounts/agyLogin.live.test.ts`
import { mkdtempSync } from "node:fs";
import { readdir } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { expect, it } from "vitest";
import { AgyBackend, defaultSpawn } from "../backends/agy/index.js";
import { oneCall } from "../sessions/oneCall.js";
import { killTree } from "../browser/electron.js";
import { runLogin } from "./login.js";
import { AgySlot, removeTemp } from "./slots.js";
import { tryAgy } from "./tryAccount.js";
import { CHECK } from "./verify.js";

it.runIf(process.env.SILENCE_LIVE_AGY === "1")("after one choice the login is saved and answers, or the page to verify at is named", { timeout: 600_000 }, async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "agy-login-live-"));
  try {
    const slot = new AgySlot(path.join(root, "agy"));
    const signIn = () => runLogin({ cli: "agy", accountsDir: path.join(root, "accounts"), homeVar: slot.homeVar, fileName: slot.fileName, otherFiles: slot.otherFiles, loginEnv: (d) => slot.loginEnv(d), adopt: (d, data) => slot.adopt(d, data), demand: (s) => slot.demand(s), kill: killTree, onUrl: () => console.log("it printed a sign-in link") }).done;
    const t0 = Date.now();
    const out = await signIn();
    console.log("login took", Math.round((Date.now() - t0) / 1000), "s");
    console.log("login:", out.ok ? "saved" : `${out.reason} ${"detail" in out ? (out.detail ?? "") : ""}`);
    if (!out.ok) {
      console.log("page:", out.reason === "verify" && out.link ? new URL(out.link).host : "none");
      expect(out).toMatchObject({ ok: false, reason: "verify", link: expect.stringContaining("https://accounts.google.com/") });
      return;
    }
    await slot.write(out.data);
    const back = await slot.read();
    const { token: _t, ...who } = JSON.parse(back!.toString()) as Record<string, unknown>;
    console.log("who:", { ...who, key: "…", email: String(who.email).replace(/@.*/, "@…") }, "files:", await readdir(path.join(root, "agy", "antigravity-cli")));
    expect(slot.identity(back!)?.email).toBeTruthy();
    const said = await tryAgy({
      accountsDir: path.join(root, "accounts"), coreAgyDir: path.join(root, "agy"), login: back!,
      backend: (dir, heard) => new AgyBackend({ dataDir: dir, spawnFn: (...a) => heard.listen(defaultSpawn(...a)) }),
      ask: async (b, over) => {
        const call = oneCall(b, CHECK, { unasked: () => ({ action: "stop", why: "no tools" }), quota: () => undefined });
        void call.ended.then(over);
        return call.answer.catch((e: Error & { code?: string }) => {
          throw Object.assign(new Error(e.message), { data: { code: e.code === "verify_required" ? "verify" : e.code === "auth_required" ? "login" : undefined } });
        });
      },
    });
    console.log("check:", said.check, "page:", said.link ? new URL(said.link).host : "none");
    expect(said.check.state === "ok" || said.link !== undefined).toBe(true);
  } finally {
    await removeTemp(root);
  }
});
