// What an AI that works beside a chat (`delegate`, automatic review) was refused because only the user could allow it (T-416).
// It never gets a card of its own: the AI of the chat is told what was left out. No numbers and no word on what
// would happen next: both depend on the mode, the rules and the kind of call, and only `decideInner` knows them.
import type { ToolCall } from "../backends/types.js";
import { hitsIn } from "../jobs/leaks.js";
import { policy } from "../risk/policy.js";
import { toolSummary } from "../store/chatLog.js";

/** What makes a command that only reads one to ask about. */
const ASKS = new Set(["FS_OUTSIDE_WS", "SECRET_READ", "TAINTED_CONTEXT"]);

/** A command that only reads, but reaches what is not read without the user. Ask mode refuses it before that, and Codex reads every file with one. */
export function readsWithUser(call: ToolCall, codes: readonly string[]): boolean {
  const reads = policy().read_only_shell;
  return call.kind === "shell" && codes.some((c) => reads.includes(c)) && codes.every((c) => reads.includes(c) || ASKS.has(c));
}

export const CHILD_NEEDS_USER =
  "this call needs the user's permission, and the user is not asked for an AI that works beside the chat. Do not try it again or reach the same thing another way. Go on without it, and say in your answer what you could not see.";

/** For every AI that works beside a chat: not each CLI tells its model why a call was refused (Codex says the user refused it). */
export const REFUSED_HINT =
  "A call that needs the user's permission, such as reading outside this folder or a file with secrets, is refused by 5ilence without asking anybody: do not try it again, go on without it, and say what you could not see.";

/** Its plan would become a card of the chat, and a click on it would let the chat's AI carry it out. */
export const NO_PLAN = "you work beside the chat and cannot hand in a plan. Put it in your answer.";

/** Longest list, and longest entry of it, that the AI of the chat gets. */
const ITEMS_MAX = 5;
const ITEM_MAX = 200;
/** More are not kept; a CLI that tries again and again must not fill the core. */
const KEPT_MAX = 100;

/** The calls of one side run, as text written by that AI: for its data block only. */
export class RefusedCalls {
  private readonly items = new Set<string>();

  get any(): boolean {
    return this.items.size > 0;
  }

  add(call: ToolCall): void {
    if (this.items.size < KEPT_MAX) this.items.add(entry(call));
  }

  /** One line for each, quoted, so that no entry can look like the end of the block it is in. "" for none. */
  text(): string {
    if (!this.items.size) return "";
    const all = [...this.items];
    return ["Refused, as they go beyond what it may read without the user (other calls may have been refused because it is read only):", ...all.slice(0, ITEMS_MAX).map((x) => `- ${x}`), ...(all.length > ITEMS_MAX ? ["- and more"] : [])].join("\n");
  }
}

/** What the AI of the chat may do about them: 5ilence's own words, outside the data block. */
export const ABOUT_REFUSED =
  "5ilence did not ask the user about the refused calls listed above. Go on without them or find another way. If one is really needed, make the call yourself: it is judged like any call of yours, and may be refused too. Do not hand it over again, and tell the user when something stays unchecked because of it.";

function entry(call: ToolCall): string {
  let said: string;
  try {
    // A key is never passed on, whatever it stands in. Looked for before anything is cut, or half a key would not look like one.
    const raw = Object.values(call.args).flat().filter((v): v is string => typeof v === "string").join("\n");
    said = hitsIn(raw.slice(0, 16_384), true).length || raw.length > 16_384 ? call.name : toolSummary(call.name, call.args);
  } catch {
    said = call.name;
  }
  const line = said.replace(/[\s\p{C}\u2028\u2029]+/gu, " ").trim();
  return JSON.stringify(line.length > ITEM_MAX ? `${line.slice(0, ITEM_MAX - 1)}…` : line);
}
