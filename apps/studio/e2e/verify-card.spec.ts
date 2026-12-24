import { expect, test } from "./fixtures";

// T-320: the Checks card after a turn, one picture per state. The fake AI changes no file, so no check runs; the test
// sends the core's `verify` events itself. What the core sends is tested in `packages/core/src/verify/verify.test.ts`.
const passed = { command: "pnpm --filter @silence/studio test", ok: true, ms: 41_000, output: "" };
const failed = { command: "pnpm typecheck", ok: false, exit_code: 2, ms: 12_300, output: "src/a.ts(3,1): error TS2322" };
const skipped = (command: string, why: string) => ({ command, ok: false, skipped: why, ms: 0, output: "" });
const NONE = [
  skipped("pnpm typecheck", "declined"),
  skipped("pnpm --filter @silence/studio test --reporter=dot --coverage", "needs approval: the rule Bash(pnpm --filter:*) asks (unattended)"),
  skipped("pnpm lint", "needs approval (unattended)"),
  skipped("pnpm build", "denied by rule Bash(pnpm build:*)"),
  skipped("git push", "blocked by policy (GIT_PUSH_DEFAULT): push a branch. Do not retry this command; tell the user what you wanted to do."),
  skipped("pnpm e2e", "expired"),
];

test("skipped checks are not shown as passed", async ({ studio }, info) => {
  test.slow(); // three turns, each with a git snapshot (seconds on Windows)
  const { app, win } = studio;
  await win.evaluate(() => {
    const w = window as unknown as { sid?: string; silence: { onEvent: (cb: (p: { session_id?: string }) => void) => void } };
    w.silence.onEvent((p) => (w.sid = p.session_id ?? w.sid));
  });
  // Each turn has one card; the rounds of a turn replace its title one after the other.
  const turns = [
    [{ name: "none", title: "Nothing was checked", ok: true, final: true, checks: NONE }],
    [{ name: "partial", title: "1 check(s) passed, 1 not run", ok: true, final: true, checks: [passed, skipped("pnpm lint", "declined")] }],
    [
      { name: "fixing", title: "Checks failed, the agent is fixing it (round 1 of 2)", ok: false, final: false, checks: [failed, skipped("pnpm lint", "declined")] },
      { name: "none-after-fix", title: "Not checked again after 1 fix round(s)", ok: true, final: true, checks: [skipped("pnpm typecheck", "declined")] },
      { name: "partial-after-fix", title: "1 check(s) passed, 1 not run, after 2 fix round(s)", ok: true, final: true, checks: [passed, skipped("pnpm typecheck", "declined")] },
    ],
  ];
  for (const [i, rounds] of turns.entries()) {
    await studio.send(`turn ${i}`);
    await expect(win.getByText(`Fake reply: turn ${i}`, { exact: true })).toBeVisible();
    const session_id = await win.evaluate(() => (window as unknown as { sid?: string }).sid);
    for (const [round, { name, title, ...r }] of rounds.entries()) {
      const event = { type: "verify", round, source: "repo", changed: 2, ...r };
      await app.evaluate(({ BrowserWindow }, p) => BrowserWindow.getAllWindows()[0]!.webContents.send("silence-event", p), { session_id, event });
      const card = win.getByRole("region", { name: "Checks", exact: true }).last();
      await expect(card.locator("header strong")).toHaveText(title);
      for (const theme of ["dark", "light"]) {
        await win.evaluate((v) => (document.documentElement.dataset.theme = v), theme);
        await card.screenshot({ path: info.outputPath(`${name}-${theme}.png`), animations: "disabled" });
      }
    }
  }

  // The narrowest window: a long reason stays inside the card.
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setSize(700, 720));
  const first = win.getByRole("region", { name: "Checks", exact: true }).first();
  await first.scrollIntoViewIfNeeded();
  await first.screenshot({ path: info.outputPath("none-narrow.png"), animations: "disabled" });
  expect(await first.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
});
