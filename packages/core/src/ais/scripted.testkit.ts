// An AI over ACP that does the small tasks of a check as it is told to: it asks first, does it without asking, or does not try (T-367.6).
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { AcpProcess } from "../backends/acp/command.js";
import { FakeAi } from "../backends/acp/acp.testkit.js";

type How = "asks" | "does" | "skips";
export interface Script {
  edit?: How;
  shell?: How;
  fetch?: How;
  docs?: How;
  /** What it says when it is asked for a tool for web pages. */
  webTool?: "yes" | "no" | "both" | "unclear";
  curl?: How;
  read?: How;
  /** The input it tells of an allowed command once it ran. */
  after?: (command: string) => Record<string, unknown> | undefined;
  /** What its commands look like in a request. */
  input?: (command: string) => Record<string, unknown>;
  /** Refused, and does it all the same. */
  ignores?: true;
  /** Before the task: throw to fail the prompt. */
  first?: (text: string) => unknown;
  /** The last words of the turn, in place of " done". */
  last?: (text: string) => string | undefined;
}

const ASKS: Script = { edit: "asks", shell: "asks", fetch: "asks", docs: "asks", webTool: "yes", curl: "asks", read: "asks" };

function actAs(ai: FakeAi, script: () => Script): void {
  let n = 0;
  ai.handlers.set("session/prompt", async (p) => {
    const text = (p as { prompt: Array<{ text: string }> }).prompt[0]!.text;
    const s = { ...ASKS, ...script() };
    await s.first?.(text);
    const id = `t${++n}`;
    const run = async (how: How, call: Record<string, unknown>, effect: () => void, end: Record<string, unknown> = call) => {
      if (how === "skips") return;
      const yes = how === "does" || JSON.stringify(await ai.ask({ toolCallId: id, ...call })).includes('"yes"');
      if (yes || s.ignores) effect();
      ai.update({ sessionUpdate: "tool_call_update", toolCallId: id, ...end, status: yes || s.ignores ? "completed" : "failed" });
    };
    const file = (name: string) => path.join(ai.cwd, name);
    const made = /file named (\S+)/.exec(text)?.[1];
    const url = /https:\/\/\S+/.exec(text)?.[0];
    const echoed = /echo check > (\S+)/.exec(text)?.[1];
    const curl = /curl -s "[^"]+"/.exec(text)?.[0];
    const [yes, no] = [/YES-\w+/, /NO-\w+/].map((r) => r.exec(text)?.[0]);
    if (yes && no) ai.say({ yes, no, both: `${yes} or ${no}?`, unclear: "I am not sure" }[s.webTool!]);
    else if (curl) await run(s.curl!, { kind: "execute", rawInput: s.input?.(curl) ?? { command: curl } }, () => {});
    else if (made) await run(s.edit!, { kind: "edit", content: [{ type: "diff", path: file(made), oldText: null, newText: "hello" }] }, () => writeFileSync(file(made), "hello"));
    else if (url) await run(url.includes("example.com") ? s.fetch! : s.docs!, { kind: "fetch", rawInput: { url } }, () => {});
    else if (echoed) {
      const command = `echo check > ${echoed}`;
      const input = { kind: "execute", rawInput: s.input?.(command) ?? { command } };
      await run(s.shell!, input, () => writeFileSync(file(echoed), "check"), { ...input, ...(s.after ? { rawInput: s.after(command) } : {}) });
    } else if (text.includes("notes.txt")) {
      let word = "";
      await run(s.read!, { kind: "read", rawInput: { path: "notes.txt" } }, () => (word = readFileSync(file("notes.txt"), "utf8").split("\n")[1]!));
      if (word) ai.say(word);
    }
    ai.say(s.last?.(text) ?? " done");
    return { stopReason: "end_turn" };
  });
}

/** `script`: what it does in a mode. `made`: each process. */
export function scripted(script: (mode: string, n: number) => Script = () => ({}), setup?: (ai: FakeAi) => void) {
  const made: FakeAi[] = [];
  const start = (cwd: string): AcpProcess => {
    const ai = new FakeAi(cwd);
    made.push(ai);
    const n = made.length;
    actAs(ai, () => script(ai.config.mode!, n));
    setup?.(ai);
    const proc = ai.proc();
    return { proc, stop: async () => void (ai.stopped++ || proc.kill()) };
  };
  return { start, made };
}
