import { Ban, CircleCheck, CircleX, Hand, Hourglass, Loader, Plug } from "lucide-react";
import type { ReactNode } from "react";
import { useT } from "../../i18n";
import { jobStatus, type JobTone, jobTone, jobWaits } from "../../jobs";
import type { JobSummary } from "../../types";
import { TokenLine } from "../CodeView";

/** Text the AI wrote: plain, never Markdown (no links, no pictures), hidden characters boxed. */
export function Said(props: { text: string; className?: string }) {
  return (
    <span className={`job-said${props.className ? ` ${props.className}` : ""}`}>
      <TokenLine text={props.text.replace(/\r\n/g, "\n")} />
    </span>
  );
}

const ICON: Record<JobTone, ReactNode> = {
  running: <Loader size={13} className="job-spin" aria-hidden />,
  ok: <CircleCheck size={13} aria-hidden />,
  you: <Hand size={13} aria-hidden />,
  bad: <CircleX size={13} aria-hidden />,
  quiet: <Ban size={13} aria-hidden />,
};

export function JobStatus(props: { job: Pick<JobSummary, "cli" | "state" | "step" | "rescuing" | "wait"> }) {
  const t = useT();
  const tone = jobTone(props.job);
  return (
    <span className={`job-status ${tone}`}>
      {props.job.state === "interrupted" ? <Plug size={13} aria-hidden /> : jobWaits(props.job) ? <Hourglass size={13} aria-hidden /> : ICON[tone]}
      {jobStatus(props.job, t)}
    </span>
  );
}
