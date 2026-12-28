// The list of steps an AI works through, shown to the user while it works (T-348). One core tool for every CLI: what each
// has of its own differs (Claude's task tools, Codex `update_plan`, nothing seen from agy) and is seldom used unasked.
import type { CoreTool } from "../backends/types.js";

export const STEPS_TOOL = "update_steps";
/** More steps than this, or longer ones, are no longer a list one takes in at a glance. */
export const MAX_STEPS = 12;
export const MAX_STEP_CHARS = 120;
export const MAX_INTRO_CHARS = 200;

/** `current`: index of the step being worked on; every one before it is done. `steps.length` = all done. */
export interface StepList {
  steps: string[];
  current: number;
  /** One sentence above the list: what it is about to do. */
  intro?: string;
}

/** Why a sub-agent may not touch the list. */
export const STEPS_MAIN_ONLY = "The list of steps belongs to the main agent. Go on with your own task without it.";

/** Part of the system prompt: when to use the tool. */
export const STEPS_HINT = [
  // A Codex chat opened before the tool existed is resumed without it, and still gets this text.
  "If you have the `update_steps` tool, 5ilence shows the user the steps you are working through, and you keep that list with it, whatever todo or task tool you have of your own.",
  "Use it for every request that takes three or more steps of work: before the first step send the whole list, then call it again each time you begin the next step, together with that step's first tool call, and with `done` before your final answer.",
  "A step is a result the user can recognise (`Fix the total for several items`), not an action of yours (`Read the files`). If you must look around before you can plan, make that the first step and send a better list once you know. Testing is a step of its own, and so is handing over (docs, commit, pull request). When the user changes the request, send a new list.",
  "Do not use it for a question, a small edit or anything you finish in a call or two. The list is for the user to follow: do not repeat it in your text.",
].join(" ");

/** For a CLI that forgets the hint (Codex, measured 2026-12-28: 5 of 8 jobs without it, 7 of 8 with it), said again with each message. */
export const STEPS_NOTE = "If this message asks for work of three or more steps, such as finding a fault, fixing it and testing the fix, call `update_steps` with the whole list before you run or change anything, and again each time you begin the next step. Not for a question or a small edit.";

/** The new list, or what is wrong with the call (told to the AI). */
export function nextSteps(args: Record<string, unknown>, before: StepList | undefined): StepList | string {
  const given = Array.isArray(args.steps)
    ? args.steps.filter((x): x is string => typeof x === "string").map((x) => x.replace(/\s+/g, " ").trim()).filter(Boolean)
    : [];
  if (given.length > MAX_STEPS) return `At most ${MAX_STEPS} steps: merge some.`;
  const steps = given.length ? given.map((x) => (x.length > MAX_STEP_CHARS ? `${x.slice(0, MAX_STEP_CHARS - 1)}…` : x)) : before?.steps;
  const said = typeof args.intro === "string" ? args.intro.replace(/\s+/g, " ").trim() : "";
  const intro = said ? (said.length > MAX_INTRO_CHARS ? `${said.slice(0, MAX_INTRO_CHARS - 1)}…` : said) : before?.intro;
  const more = intro ? { intro } : {};
  if (!steps) return "There is no list yet: send `steps` (the whole plan) and `current` in one call.";
  const at = String(args.current ?? "").trim().toLowerCase();
  if (at === "done") return { steps, current: steps.length, ...more };
  const n = /^\d+$/.test(at) ? Number(at) : NaN;
  // A new list says enough by itself: agy's first one came without a usable `current` (seen on 1.6.4).
  if (given.length && !(n >= 1)) return { steps, current: 0, ...more };
  if (!(n >= 1 && n <= steps.length)) return `\`current\` must be a number from 1 to ${steps.length}, or "done".`;
  return { steps, current: n - 1, ...more };
}

export function stepsTool(update: (args: Record<string, unknown>) => StepList | string): CoreTool {
  return {
    name: STEPS_TOOL,
    description:
      "Show the user the steps of the current request and which one you are on. First call: `intro`, `steps` (the whole plan) and `current` \"1\". " +
      "After that `current` alone, each time you begin a step; send `steps` again only when the plan changes. Nothing is run by this tool and the user does not answer it.",
    params: {
      current: { type: "string", required: true, description: 'Number of the step you begin now (1 = the first); the ones before it count as finished. "done" when all are.' },
      steps: { type: "string[]", description: `The whole plan in order, at most ${MAX_STEPS}: short phrases (about 7 words), in the user's language, no numbering.` },
      intro: { type: "string", description: "With the first list: one short sentence in the user's language on what you are about to do." },
    },
    run: async (args) => {
      const r = update(args);
      if (typeof r === "string") return { text: r, isError: true };
      return { text: r.current === r.steps.length ? "Shown: all steps done." : `Shown: step ${r.current + 1} of ${r.steps.length}.` };
    },
  };
}
