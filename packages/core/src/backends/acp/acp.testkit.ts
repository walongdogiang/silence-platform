// An AI over ACP that a test plays by hand: no process, no model.
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { FakeServer } from "../shared/fakeServer.testkit.js";
import type { AcpProcess } from "./command.js";
import { type AcpAi, AcpBackend, type AcpBackendOptions } from "./index.js";

type Msg = Record<string, unknown>;

export const OPTIONS = [{ optionId: "always", kind: "allow_always" }, { optionId: "yes", kind: "allow_once" }, { optionId: "no", kind: "reject_once" }];
export const YES = { outcome: { outcome: "selected", optionId: "yes" } };
export const NO = { outcome: { outcome: "selected", optionId: "no" } };
export const CANCELLED = { outcome: { outcome: "cancelled" } };

const select = (id: string, category: string, currentValue: string, values: string[]) => ({ id, category, type: "select", currentValue, options: values.map((value) => ({ value, name: value.toUpperCase() })) });

/** One process of the AI. */
export class FakeAi extends FakeServer {
  /** Its settings, as Claude has them: it opens in the mode that asks for nothing. */
  readonly config: Record<string, string> = { mode: "auto", model: "big", effort: "high" };
  /** The answer to `session/prompt`: ends the turn. */
  private ends: Array<(res: Msg) => void> = [];
  stopped = 0;

  constructor(readonly cwd: string) {
    super();
    this.handlers.set("initialize", () => ({ protocolVersion: 1, agentInfo: { version: "9.9" }, agentCapabilities: { promptCapabilities: { image: true } } }));
    this.handlers.set("session/new", () => ({ sessionId: "s1", configOptions: this.options() }));
    this.handlers.set("session/set_config_option", (p) => {
      this.config[p.configId === "reasoning" ? "effort" : String(p.configId)] = String(p.value);
      return { configOptions: this.options() };
    });
    this.handlers.set("session/prompt", () => new Promise((r) => this.ends.push(r as (res: Msg) => void)));
  }

  options(): Msg[] {
    return [select("mode", "mode", this.config.mode!, ["auto", "ask"]), { ...select("model", "model", this.config.model!, []), options: [{ group: "all", name: "All", options: [{ value: "big", name: "Big" }, { value: "small", name: "Small" }] }] }, select("reasoning", "thought_level", this.config.effort!, ["low", "high"])];
  }

  update(u: Msg): void {
    this.notify("session/update", { sessionId: "s1", update: u });
  }

  say(text: string): void {
    this.update({ sessionUpdate: "agent_message_chunk", content: { type: "text", text } });
  }

  ask(toolCall: Msg, options = OPTIONS): Promise<Msg> {
    return this.request("session/request_permission", { sessionId: "s1", toolCall, options }).then((m) => m.result as Msg);
  }

  end(stopReason: string): void {
    this.ends.shift()!({ stopReason });
  }

  /** Text of the prompts it got. */
  prompts(): string[] {
    return this.sent("session/prompt").map((m) => ((m.params as { prompt: Array<{ text?: string }> }).prompt[0]!.text ?? ""));
  }
}

export const AI: AcpAi = { id: "acp-foo", name: "Foo", command: "foo", args: ["acp"], mode: "ask" };

/** The adapter with fake processes; `made` holds each, `setup` may change one before it is used. */
export function fakeAcp(o: { ai?: Partial<AcpAi>; opts?: AcpBackendOptions; setup?: (f: FakeAi) => void } = {}) {
  const made: FakeAi[] = [];
  const start = (cwd: string): AcpProcess => {
    const f = new FakeAi(cwd);
    o.setup?.(f);
    made.push(f);
    const proc = f.proc();
    return { proc, stop: async () => void (f.stopped++ || proc.kill()) };
  };
  const backend = new AcpBackend({ ...AI, ...o.ai }, { start, ...o.opts });
  return { backend, made, last: () => made.at(-1)! };
}

export const tick = (ms = 15) => new Promise((r) => setTimeout(r, ms));

/** A server of `mcpServers`, as the AI is given it. */
export type Given = { name: string; command: string; args: string[]; env: Array<{ name: string; value: string }> };
export const givenTo = (ai: FakeAi): Given[] => (ai.sent("session/new")[0]!.params as { mcpServers: Given[] }).mcpServers;

/** The bridge of `s`, really started, and spoken to as an AI does. */
export function startBridge(s: Given) {
  const proc = spawn(s.command, s.args, { env: { ...process.env, ...Object.fromEntries(s.env.map((v) => [v.name, v.value])) }, stdio: ["pipe", "pipe", "ignore"], windowsHide: true });
  const waiting = new Map<number, (m: Msg) => void>();
  createInterface({ input: proc.stdout }).on("line", (l) => {
    const m = JSON.parse(l) as Msg;
    waiting.get(m.id as number)?.(m.result as Msg);
  });
  let n = 0;
  const say = (method: string, params: Msg) => new Promise<Msg>((r) => {
    waiting.set(++n, r);
    proc.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: n, method, params })}\n`);
  });
  return {
    tools: async () => (await say("tools/list", {})).tools as Array<{ name: string; description: string }>,
    call: async (name: string, args: Msg = {}) => {
      const r = (await say("tools/call", { name, arguments: args })) as { content: Array<{ text?: string }>; isError?: boolean };
      return `${r.isError ? "ERROR " : ""}${r.content[0]?.text}`;
    },
    stop: () => void proc.kill(),
  };
}
