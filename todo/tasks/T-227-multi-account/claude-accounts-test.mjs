// Manual test for T-227.3: does a second Claude account in its own CLAUDE_CONFIG_DIR leave the first one
// alone, and can it continue the same chat? Run it yourself in a terminal:
//   node claude-accounts-test.mjs            the whole test (needs a second Claude account)
//   node claude-accounts-test.mjs --first    only the part with the account in use (no sign-in)
// It never reads, copies or prints a login file. The first account's folder is only used, not changed,
// apart from one small test chat, which is removed at the end. About 5 short Haiku turns in total.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const firstOnly = process.argv.includes("--first");
const home = path.join(os.homedir(), ".claude");
const root = mkdtempSync(path.join(os.tmpdir(), "claude-two-"));
const work = path.join(root, "work");
const second = path.join(root, "second");
mkdirSync(work);
mkdirSync(path.join(second, "projects"), { recursive: true });

// A plain terminal's environment: no key or host-app variable may replace the saved login.
const env = {};
for (const [k, v] of Object.entries(process.env)) if (!/^(ANTHROPIC_|CLAUDE)/i.test(k)) env[k] = v;
const run = (dir, args, inherit = false) =>
  spawnSync("claude", args.map((a) => (/\s/.test(a) ? `"${a}"` : a)), {
    cwd: work,
    env: dir ? { ...env, CLAUDE_CONFIG_DIR: dir } : env,
    shell: true,
    encoding: "utf8",
    stdio: inherit ? "inherit" : ["ignore", "pipe", "pipe"],
    timeout: inherit ? 15 * 60_000 : 120_000,
  });
const json = (r) => {
  try {
    return JSON.parse(r.stdout);
  } catch {
    return {};
  }
};
const status = (dir) => json(run(dir, ["auth", "status"]));
const ask = (dir, prompt, resume) => json(run(dir, ["-p", prompt, "--model", "haiku", "--output-format", "json", ...(resume ? ["--resume", resume] : [])]));

const results = [];
const check = (name, ok, note = "") => {
  results.push(ok);
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${note ? `  (${note})` : ""}`);
  return ok;
};
const why = (r) => (r.is_error || r.result === undefined ? String(r.result ?? "no answer").slice(0, 160) : "");

let link = "";
let chatDir = "";
let chat = "";
let signedIn = false;
try {
  console.log("\n1. The account in use");
  const a = status();
  if (!check("signed in", a.loggedIn === true && a.authMethod === "claude.ai")) throw new Error("sign in with `claude auth login` first");
  const one = ask(null, "Remember the word PELICAN. Reply with OK only.");
  chat = one.session_id ?? "";
  if (!check("starts a test chat", Boolean(chat) && !one.is_error, why(one))) throw new Error("the first account could not run a turn");
  const project = readdirSync(path.join(home, "projects")).find((n) => existsSync(path.join(home, "projects", n, `${chat}.jsonl`)));
  if (!check("the chat's file is found", Boolean(project))) throw new Error("chat file not found");
  chatDir = path.join(home, "projects", project);

  if (!firstOnly) {
    console.log("\n2. Sign in to the SECOND account. A browser opens; if it picks the first account, open the link in a private window.");
    // Only this test chat's folder is shared, never the whole history.
    link = path.join(second, "projects", project);
    symlinkSync(chatDir, link, "junction");
    writeFileSync(path.join(root, "note.md"), "The secret colour is TURQUOISE.\n");
    writeFileSync(path.join(second, "CLAUDE.md"), `@${path.join(root, "note.md").replaceAll("\\", "/")}\n`);
    run(second, ["auth", "login"], true);
    const b = status(second);
    signedIn = b.loggedIn === true;
    if (!check("second account signed in", signedIn)) throw new Error("the sign-in did not finish");
    if (!check("it is another account", Boolean(b.email) && b.email !== a.email)) throw new Error("both are the same account: run again and use a private window");

    console.log("\n3. Both accounts, same chat");
    const r1 = ask(null, "Reply with OK only.");
    check("first account still works after the second sign-in", !r1.is_error && r1.result !== undefined, why(r1));
    const r2 = ask(second, "Which word did I ask you to remember? One word.", chat);
    check("second account continues the first account's chat", /pelican/i.test(r2.result ?? ""), why(r2));
    const r3 = ask(second, "What is the secret colour in your instructions? One word.");
    check("shared instructions reach the second account", /turquoise/i.test(r3.result ?? ""), why(r3));
    const r4 = ask(null, "Which word did I ask you to remember? One word.", r2.session_id ?? chat);
    check("first account continues it again", /pelican/i.test(r4.result ?? ""), why(r4));

    console.log("\n4. Sign the second account out");
    run(second, ["auth", "logout"]);
    signedIn = status(second).loggedIn === true;
    check("second account signed out", !signedIn);
    const r5 = ask(null, "Reply with OK only.");
    check("first account still works", !r5.is_error && r5.result !== undefined, why(r5));
  }
} catch (e) {
  console.log(`\nStopped: ${e.message}`);
  results.push(false);
} finally {
  if (signedIn) run(second, ["auth", "logout"]);
  // The link first and by itself, so removing the test folder can never reach the real one.
  if (link && existsSync(link)) unlinkSync(link);
  if (!link || !existsSync(link)) rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  // This run's own project folder: its name ends with this run's random temp name.
  const tail = `${path.basename(root)}-work`;
  if (chatDir && path.basename(chatDir).endsWith(tail)) rmSync(chatDir, { recursive: true, force: true });
  else if (chatDir) console.log(`Left in place: ${chatDir}`);
}
console.log(`\n${results.every(Boolean) ? "ALL PASS" : "NOT ALL PASS"} (${results.filter(Boolean).length}/${results.length})`);
process.exitCode = results.every(Boolean) ? 0 : 1;
