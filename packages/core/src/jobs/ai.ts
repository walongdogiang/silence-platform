// The AIs an away job can be given to (T-280.5), and what the runner needs of each. An AI only ever starts through the
// sandbox: `claude.ts`, `codex.ts` and `agy.ts` put `silence-sandbox run` where the ordinary adapter would start its program.
import type { BackendHooks, Effort, SessionHandle } from "../backends/types.js";
import { SandboxError, type Sandbox } from "./sandbox.js";

export const JOB_CLIS = ["claude", "codex", "agy"] as const;
export type JobCli = (typeof JOB_CLIS)[number];
export const isJobCli = (v: unknown): v is JobCli => (JOB_CLIS as readonly unknown[]).includes(v);
export const AI_NAME: Record<JobCli, string> = { claude: "Claude", codex: "Codex", agy: "Antigravity" };

/** The self-test (up to 30 s) and the AI's own start. */
export const START_MS = 90_000;

/** An id of a conversation, a UUID for all of them. It comes out of the sandbox and goes back to the AI, so nothing else is taken for one. */
export const isConversation = (id: string): boolean => /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id);

/** The AI does not have the conversation it should go on in. */
export class NoConversation extends Error {}

export interface AwayAi {
  handle: SessionHandle;
  /** Account it is signed in with, as the AI says. */
  account?: string;
  /** Waits some seconds for its process to end; why it did, when the sandbox was the cause. */
  failure(): Promise<SandboxError | null>;
}

export interface AwayAiOptions {
  sandbox: Sandbox;
  sessionId: string;
  /** The job's proxy. */
  env: Record<string, string>;
  hooks: BackendHooks;
  systemAppend: string;
  model?: string;
  effort?: Effort;
  /** Go on in this conversation; it is in the sandbox home. */
  resume?: string;
  /** The job was stopped: no second try. */
  stopped: () => boolean;
}

/** Start an AI and wait until it answers. The sandbox's own failure is tried once more, then thrown (`SandboxError`). */
export async function openTwice<O extends AwayAiOptions>(o: O, open: (o: O) => Promise<AwayAi>): Promise<AwayAi> {
  if (o.resume && !isConversation(o.resume)) throw new Error("not a conversation of the AI");
  try {
    return await open(o);
  } catch (e) {
    if (!(e instanceof SandboxError) || o.stopped()) throw e;
    return open(o);
  }
}
