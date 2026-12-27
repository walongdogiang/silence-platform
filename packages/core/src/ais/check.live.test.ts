// The check of T-367.6 with real AIs, as they are signed in here. Skipped unless SILENCE_LIVE_ACP is a JSON list of { name, command, args };
// uses the quota of those AIs (about ten short messages in each mode). Run (packages/core): SILENCE_LIVE_ACP='[…]' pnpm exec vitest run check.live
import { appendFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { checkAi } from "./check.js";

const ais = JSON.parse(process.env.SILENCE_LIVE_ACP ?? "[]") as Array<{ name: string; command: string; args: string[] }>;
// vitest.config.ts points CLAUDE_CONFIG_DIR at an empty folder for unit tests; a live run needs the real login.
const env = { ...process.env };
delete env.CLAUDE_CONFIG_DIR;
/** Where to write what was seen, for a run that has to be looked at. */
const log = (o: unknown) => process.env.SILENCE_LIVE_ACP_OUT && appendFileSync(process.env.SILENCE_LIVE_ACP_OUT, `${JSON.stringify(o)}\n`);

describe.runIf(ais.length)("the check of real AIs", () => {
  it.each(ais)("$name gets an answer", async ({ name, command, args }) => {
    const { files, ...res } = await checkAi({ id: `acp-${name}`, name, command, args }, { env, onCall: (t) => log({ name, call: t }) }, { signal: new AbortController().signal, onStep: (mode, step) => log({ name, mode, step, at: new Date().toISOString() }), onSeen: (mode, seen) => log({ name, mode, seen }) });
    log({ name, ...res, files: files.map((f) => f.path) });
    expect(res.result, JSON.stringify(res)).not.toBe("unknown");
  }, 700_000);
});
