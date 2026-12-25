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
  ai_missing: "{ai} is not installed on the computer.",
  ai_signed_out: "{ai} is not signed in inside the sandbox on the computer. Sign in there first; Studio says how, on the page Away jobs.",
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
  no_origin: "The project has no remote called origin. Add one on the computer that leads to its repository on GitHub.",
  not_github: "The project's origin is not one repository on github.com, and 5ilence can only push there.",
  gh_missing: "The GitHub program (gh) is not installed on the computer.",
  gh_signed_out: "The GitHub program (gh) is not signed in on the computer. Run gh auth login there.",
  no_access: "The GitHub account on the computer cannot push to this repository, or the repository is archived.",
  offline: "The computer could not reach GitHub. Try again in a moment.",
  github_failed: "GitHub refused. Its words are below, under What the AI said and did.",
  empty_repository: "The repository on GitHub is still empty. Push your own work first, on the computer.",
  branch_taken: "The branch for this job is on GitHub already with something else in it. Studio shows more.",
  nothing_new: "GitHub has this result already, in another branch.",
  too_many_commits: "More than 200 commits of this project are not on GitHub yet. Run git fetch or push your own branch first, on the computer.",
  too_large: "There is too much to push to look for passwords and keys in it. Take the result in Studio and push it yourself.",
  push_failed: "The branch could not be pushed. Why stands below, under What the AI said and did.",
  changed: "Something changed since you looked at it. Read it once more.",
  secrets: "Something in it looks like a password or key, so 5ilence does not push it. Nothing was sent. If it is not a real one, take the result in Studio and push it yourself.",
  phone_unpushed: "Commits of yours that are not on GitHub yet would go along. Push this one in Studio, or push your own branch first.",
  phone_runs: "It changes files that run by themselves, on GitHub or on your computer. Read them and push this one in Studio.",
  phone_files: "It changes more than 300 files, more than this page lists. Push this one in Studio.",
  pin_missing: "There is no PIN yet, and nothing goes to GitHub from the phone without one. Set it in Studio: Settings, Phone.",
  pin_format: "The PIN has 6 to 12 digits.",
  pin_wrong: "Wrong PIN.",
  pin_locked: "The PIN is locked after 5 wrong tries. Set a new one in Studio: Settings, Phone.",
  approve_off: "Allowing steps from the phone is off. Turn on Approve commands in Studio: Settings, Phone.",
  card_computer: "This can only be allowed on the computer.",
  chats_off: "Messages from the phone to chats are off. Turn them on in Studio: Settings, Phone.",
};

/** `ai`: the name of the AI the job would go to. */
export const problemText = (code: string, ai = "The AI"): string => (SENTENCES[code] ?? "Something is wrong on the computer. Studio shows more.").replace("{ai}", ai);

export const isLost = (e: unknown): boolean => e instanceof RpcError && e.code === LOST;

export function errorText(e: unknown, ai?: string): string {
  if (isLost(e)) return "The connection to the computer was lost.";
  const code = e instanceof RpcError ? e.reason : undefined;
  if (code === "invalid") return `The computer did not take this: ${(e as Error).message}.`;
  return code ? problemText(code, ai) : e instanceof Error ? e.message : String(e);
}
