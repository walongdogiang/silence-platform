// What the core refused, in words for somebody who is not at the computer (T-280.7). The core sends a code; its own
// sentences name folders of the PC.
import { LOST, RpcError } from "./client";

const SENTENCES: Record<string, string> = {
  busy: "Another away job runs or waits for you, and only one can use the sandbox.",
  sandbox_missing: "The sandbox is not installed on the computer yet.",
  sandbox_broken: "The sandbox on the computer does not work right now. Studio shows why, on the page Away jobs.",
  git_missing: "Git for Windows was not found on the computer.",
  node_missing: "Node.js is not in Program Files on the computer, where the sandbox can read it.",
  not_git: "The project's folder is not there any more, or is no git repository.",
  no_commit: "The project has no commit yet.",
  shallow: "The project is a shallow clone, which away jobs cannot use.",
  partial: "The project is a partial clone, which away jobs cannot use.",
  submodules: "The project has submodules, which away jobs cannot use yet.",
  lfs: "The project uses Git LFS, which away jobs cannot use yet.",
  git_failed: "Git could not read the project on the computer.",
  config_unapproved: "The project's Claude configuration was not approved yet. Open a chat in this project in Studio and approve it.",
  config_changed: "The project's Claude configuration has uncommitted changes. Commit or undo them on the computer first.",
  verify_broken: "The project's check commands (verify.yaml) cannot be read.",
  work_kept: "Files of an earlier job are still in the sandbox. In Studio, open that job and take or drop them.",
  no_job: "This job is not there any more. It was discarded on the computer.",
  not_paused: "This job is not waiting any more.",
  answer_needed: "Write an answer first.",
  not_asked: "This job did not ask anything.",
  answer_secret: "This answer holds something that looks like a password or key, which 5ilence does not store. Say it in other words.",
  asked_changed: "The job went on since you wrote this, and stopped again. Read what it says now.",
  request_reused: "This was sent before with other words. Press the button once more to send it as a new job.",
  folder_gone: "The project's folder is not there any more.",
  not_allowed: "This project may not be used from the phone. Allow it in Studio: Settings, Phone.",
  chats_off: "Messages from the phone to chats are off. Turn them on in Studio: Settings, Phone.",
};

export const problemText = (code: string): string => SENTENCES[code] ?? "Something is wrong on the computer. Studio shows more.";

export const isLost = (e: unknown): boolean => e instanceof RpcError && e.code === LOST;

export function errorText(e: unknown): string {
  if (isLost(e)) return "The connection to the computer was lost.";
  const code = e instanceof RpcError ? e.reason : undefined;
  if (code === "invalid") return `The computer did not take this: ${(e as Error).message}.`;
  return code ? problemText(code) : e instanceof Error ? e.message : String(e);
}
