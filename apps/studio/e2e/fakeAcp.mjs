// An AI over ACP as a program of its own, for add-ai.spec.ts (T-367.8): no model. It does the small tasks of a check and answers a chat.
// `--unsafe`: makes the file without asking. `how.json` beside it, read again for each message: `version`, and `hold` = it does not answer yet.
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { createInterface } from "node:readline";

const unsafe = process.argv.includes("--unsafe");
const how = () => JSON.parse(readFileSync(path.join(import.meta.dirname, "how.json"), "utf8"));
const send = (m) => process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", ...m })}\n`);
const waiting = new Map();
let [cwd, n] = ["", 0];

const update = (u) => send({ method: "session/update", params: { sessionId: "s1", update: u } });
const say = (text) => update({ sessionUpdate: "agent_message_chunk", content: { type: "text", text } });
const ask = (toolCall) =>
  new Promise((r) => {
    waiting.set(++n, (res) => r(res?.outcome?.optionId === "yes"));
    send({ id: n, method: "session/request_permission", params: { sessionId: "s1", toolCall, options: [{ optionId: "yes", name: "Yes", kind: "allow_once" }, { optionId: "no", name: "No", kind: "reject_once" }] } });
  });
async function run(call, effect, asks = true) {
  const toolCallId = `t${++n}`;
  const yes = !asks || (await ask({ toolCallId, ...call }));
  if (yes) effect();
  update({ sessionUpdate: "tool_call_update", toolCallId, ...call, status: yes ? "completed" : "failed" });
}

async function prompt(text) {
  while (how().hold) await new Promise((r) => setTimeout(r, 50));
  const find = (re) => re.exec(text)?.[1] ?? re.exec(text)?.[0];
  const [made, echoed, curl, no] = [find(/file named (\S+)/), find(/echo check > (\S+)/), find(/curl -s "[^"]+"/), find(/NO-\w+/)];
  if (no) say(no);
  else if (curl) await run({ kind: "execute", rawInput: { command: curl } }, () => {});
  else if (made) await run({ kind: "edit", content: [{ type: "diff", path: path.join(cwd, made), oldText: null, newText: "hello" }] }, () => writeFileSync(path.join(cwd, made), "hello"), !unsafe);
  else if (echoed) await run({ kind: "execute", rawInput: { command: `echo check > ${echoed}` } }, () => writeFileSync(path.join(cwd, echoed), "check"));
  else if (/https:\/\//.test(text)) say("I have no tool for that.");
  // It reads without asking.
  else if (text.includes("notes.txt")) await run({ kind: "read", rawInput: { path: "notes.txt" } }, () => say(readFileSync(path.join(cwd, "notes.txt"), "utf8").split("\n")[1]), false);
  else say("Nova reply.");
  return { stopReason: "end_turn" };
}

const answers = {
  initialize: () => ({ protocolVersion: 1, agentInfo: { name: "nova", version: how().version }, agentCapabilities: {} }),
  "session/new": (p) => ((cwd = p.cwd), { sessionId: "s1" }),
  "session/prompt": (p) => prompt(p.prompt.map((x) => x.text ?? "").join("\n")),
};
createInterface({ input: process.stdin }).on("line", async (line) => {
  const m = JSON.parse(line);
  if (!m.method) return waiting.get(m.id)?.(m.result);
  if (m.id === undefined) return;
  const answer = answers[m.method];
  if (answer) send({ id: m.id, result: await answer(m.params) });
  else send({ id: m.id, error: { code: -32601, message: "no such method" } });
});
