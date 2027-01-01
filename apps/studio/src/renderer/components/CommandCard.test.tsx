import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CommandContext, CommandRuns } from "../runs";
import { MarkdownMessage } from "./MarkdownMessage";

const text = "Run:\n\n```powershell\ngit pull\n```\n\n```powershell\ngit switch -c <name>\n```\n\n```powershell\na\nb\n```\n";
const html = (runs: CommandRuns, on = true) =>
  renderToStaticMarkup(
    <CommandContext.Provider value={{ runs, folder: "D:/w", onShow: () => {}, onFix: () => {}, onSignIn: () => {} }}>
      <MarkdownMessage text={text} commands={on ? { chat: "s", turn: "9" } : undefined} />
    </CommandContext.Provider>,
  );

describe("CommandCard (T-394)", () => {
  it("offers Run where a command can run and may run", () => {
    const runs = new CommandRuns(async () => ({}));
    expect(html(runs).match(/Run in D:\/w/g)).toHaveLength(1);
    expect(html(runs).match(/class="cmd-card"/g)).toHaveLength(2);
    expect(html(runs, false)).not.toContain("Run in");
  });

  it("says how it went", async () => {
    const runs = new CommandRuns(async (_m, p) => ({ state: "started", run: { ...(p as object), cwd: "D:/w", started_at: 1 } }), () => 1);
    await runs.run({ chat: "s", block: `9:${text.indexOf("```")}` }, "git pull", "D:/w");
    const id = runs.list("s")[0]!.run_id;
    expect(html(runs)).toContain("Running");
    runs.output("s", id, "", ["conflict"]);
    runs.exit("s", id, { code: 1, ms: 2000 });
    const bad = html(runs);
    expect(bad).toContain("Failed after 2s (exit code 1)");
    expect(bad).toContain("conflict");
    expect(bad).toContain("Ask the AI to fix it");
  });

  it("asks before what is dangerous, and has no Run on what is blocked", async () => {
    const block = `9:${text.indexOf("```")}`;
    const ask = new CommandRuns(async () => ({ state: "ask", codes: ["GIT_DESTRUCTIVE"] }));
    await ask.run({ chat: "s", block }, "git pull", "D:/w");
    expect(html(ask)).toContain("Run anyway");
    const unnamed = new CommandRuns(async () => ({ state: "ask", codes: [] }));
    await unnamed.run({ chat: "s", block }, "git pull", "D:/w");
    expect(html(unnamed)).toContain("This can destroy work or data for good.");
    const no = new CommandRuns(async () => ({ state: "blocked", codes: ["FS_DELETE_SYSTEM"] }));
    await no.run({ chat: "s", block }, "git pull", "D:/w");
    expect(html(no)).toContain("5ilence does not run this.");
    expect(html(no)).not.toContain("Run in D:/w");
  });
});
