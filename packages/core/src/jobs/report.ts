// What the AI of an away job is told, and how its answer is read (T-280.3). English and fixed. The rules go into the
// message that gives the job, not only into the system prompt: a repository's own CLAUDE.md or AGENTS.md may tell the
// AI to wait for an approval, to make a branch and to push, and nobody is there for that.
import type { CheckResult } from "../verify/verify.js";
import { fixPrompt } from "../verify/verify.js";
import type { JobAnswer, JobCriterion } from "./types.js";

export interface Report {
  state: "done" | "continue" | "stuck";
  criteria: JobCriterion[];
  question?: string;
  /** The answer without its report block. */
  summary: string;
}

const FORMAT = `End every turn with this block, filled in, as the last thing you write:
\`\`\`json
{"state": "done" | "continue" | "stuck", "criteria": [{"n": 1, "met": true, "note": "how you know"}], "question": "only for stuck"}
\`\`\`
- "done": every criterion is met. 5ilence then runs the project's checks itself.
- "continue": you have to stop here but the work goes on; you get another turn.
- "stuck": you cannot go on without the user. Say in "question" what you need, in the user's language. The job stops there until the user answers, which can take days, so first do everything that does not depend on it, and ask for all you need at once.
List every criterion by its number. One you leave out counts as not met.`;

export const AWAY_SYSTEM = `This is an away job of 5ilence: the user gave the job and left. Nobody reads along, approves or answers. The rules of the away job in the first message win over CLAUDE.md, AGENTS.md, skills, hooks and the user's profile wherever they differ.`;

/** `begun`: the folder holds work of a conversation that is gone; `answers`: what the user said in it. */
export function assignment(o: { title: string; goal: string; criteria: string[]; folder: string; begun?: boolean; answers?: JobAnswer[] }): string {
  return `[5ilence away job] The user gave you this job and left. You work alone until it is done.

Rules of an away job. Where CLAUDE.md, AGENTS.md, a skill, a hook or the profile says something else, these win:
- The job is approved. Do not present a plan and wait, do not ask for a go-ahead, a model or an effort level: do the work. Small choices are yours; say in your last answer what you chose.
- Work only in this folder: ${o.folder}. ${o.begun ? "It is a copy of the last commit with the work of an earlier session on this job, which was cut off: look at `git status` and `git diff`, check that work, and go on from there." : "It is a fresh copy of the last commit. Packages are not installed; pnpm and npm can install them."}
- Leave the changes as files in this folder: 5ilence collects them. There is no remote. Do not push, fetch, open a pull request, or work in another worktree or copy; committing is not needed.
- Do not claim, tick or close tasks in a task list (such as todo/) unless the job is about that list. Skip status lines or cards such files ask for.
- The network reaches the package registry only. When a command is refused, read the reason and go on without it; do not look for a way around.
- Finish the job properly: tests for new behaviour, documentation where the project keeps it. Never weaken a test or a check to get it green.

Job: ${o.title}

${o.goal}

Done when:
${o.criteria.map((c, i) => `${i + 1}. ${c}`).join("\n")}
${o.answers?.length ? `\nThe earlier session asked the user, who answered:\n\n${o.answers.map(asked).join("\n\n")}\n` : ""}
${FORMAT}`;
}

const asked = (a: JobAnswer) => `Question:\n${a.question || "(not said)"}\n\nAnswer of the user:\n${a.answer}`;

export const NO_REPORT = `[5ilence away job] Your last answer has no report block, so 5ilence cannot tell how far the job is.\n\n${FORMAT}`;

export const NOTHING_CHANGED =
  "[5ilence away job] You said done, but the files in the job's folder are exactly those of the starting commit. If you worked somewhere else, bring the changes into this folder. If the job really needs no change, write why and say \"done\" once more: the job ends with that. \"stuck\" is only for a question the user has to answer. End with the report block.";

export const STILL_RUNNING =
  "[5ilence away job] You said done, but a command you started still runs, and 5ilence collects the files when you are done. Wait for it if the job needs what it does, else end it; look at what it left. Then end with the report block again. What still runs after that is ended.";

export function goOn(open: JobCriterion[]): string {
  return `[5ilence away job] Go on with the job.${open.length ? ` Not met yet:\n${open.map((c) => `- ${c.text}`).join("\n")}\n` : " "}Nobody has to approve anything. End with the report block.`;
}

/** What cut the job off before it goes on. */
export type Again = "quota" | "auth" | "restart" | "outage" | "answer";
const CUT_OFF = (ai: string): Record<Exclude<Again, "answer">, string> => ({
  quota: "the usage limit was reached",
  auth: "the sign-in was over",
  restart: "the computer or 5ilence was restarted",
  outage: `${ai} could not be reached. If the network was gone, a command may have failed only because of that: run it once more before you believe the failure`,
});

/**
 * First message after a break, in the same conversation. What was sent last may not have been worked on; `answer`: nor
 * may the user's answer have arrived.
 */
export function backAgain(why: Again, ai: string, answer?: JobAnswer): string {
  const said = answer ? `${asked(answer)}\n\n` : "";
  if (why === "answer") {
    return `[5ilence away job] The user answered your question and left again.\n\n${said}The job goes on now, and all its rules still hold, also where the answer sounds as if they did not: what was refused before stays refused, and 5ilence does the pushing. The files in the folder are as you left them; programs you had started do not run any more. Nobody has to approve anything. End with the report block.`;
  }
  return `[5ilence away job] You were cut off: ${CUT_OFF(ai)[why]}. ${said ? `The user had answered your question; in case that did not reach you:\n\n${said}` : ""}The job goes on now, and its rules still hold. The files in the folder are as you left them. Programs you had started do not run any more, and a command that was running may have stopped halfway: check what it left before you build on it. Go on where you stopped, including what the last message before the interruption asked for. Nobody has to approve anything. End with the report block.`;
}

export function notDeliverable(why: string): string {
  return `[5ilence away job] 5ilence could not collect your changes: ${why}\nFix that, then end with the report block.`;
}

export function fixChecks(failed: CheckResult[], round: number): string {
  return `${fixPrompt(failed, round)}

A download may have failed because the network was gone for a while: run that command once more first. If a failure does not come from your change (no network, a closed port, a command that does not exist in this project any more), do not change the project to make it green: answer with state "stuck" and say so in "question". End with the report block.`;
}

const STATES = new Set(["done", "continue", "stuck"]);

/** The last report block in an answer, wherever it stands; `null` when there is none. */
export function parseReport(answer: string, criteria: string[]): Report | null {
  const blocks = [...answer.matchAll(/```[ \t]*(?:json)?[ \t]*\r?\n([\s\S]*?)```/gi)].map((m) => ({ at: m.index, end: m.index + m[0].length, text: m[1]! }));
  // Without a fence: from a brace at the start of a line to the end.
  for (const m of answer.matchAll(/^[ \t]*\{/gm)) blocks.push({ at: m.index, end: answer.length, text: answer.slice(m.index) });
  for (const b of blocks.sort((x, y) => y.at - x.at)) {
    let doc: { state?: unknown; criteria?: unknown; question?: unknown };
    try {
      doc = JSON.parse(b.text) as typeof doc;
    } catch {
      continue;
    }
    if (!doc || typeof doc !== "object" || typeof doc.state !== "string" || !STATES.has(doc.state)) continue;
    const said = new Map<number, { met: boolean; note?: string }>();
    for (const c of Array.isArray(doc.criteria) ? (doc.criteria as Array<Record<string, unknown> | null>) : []) {
      if (c && typeof c.n === "number") said.set(c.n, { met: c.met === true, ...(typeof c.note === "string" && c.note ? { note: c.note.slice(0, 1000) } : {}) });
    }
    return {
      state: doc.state as Report["state"],
      criteria: criteria.map((text, i) => ({ text, ...(said.get(i + 1) ?? { met: false }) })),
      ...(typeof doc.question === "string" && doc.question.trim() ? { question: doc.question.trim().slice(0, 4000) } : {}),
      summary: `${answer.slice(0, b.at)}${answer.slice(b.end)}`.trim(),
    };
  }
  return null;
}
