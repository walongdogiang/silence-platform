import { GitBranch } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useT } from "../../i18n";
import { branchName } from "../../jobs";
import type { JobRecord } from "../../types";
import { errorText } from "./useJobs";

/**
 * Name of the branch for a job's result. The core makes it (`job.branch`) and refuses a name that is taken; the refusal
 * stays under the field. Same frame and keys as `AttachPrDialog`: Enter = Create, Esc / backdrop = Cancel.
 */
export function JobBranchDialog(props: { job: JobRecord; runs: number; onCreate: (name: string) => Promise<void>; onClose: () => void }) {
  const t = useT();
  const { job, onClose } = props;
  const boxRef = useRef<HTMLDivElement>(null);
  const fieldRef = useRef<HTMLInputElement>(null);
  const alive = useRef(true);
  const [name, setName] = useState(() => branchName(job));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    alive.current = true;
    const opener = document.activeElement as HTMLElement | null;
    fieldRef.current?.focus();
    fieldRef.current?.select();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      } else if (e.key === "Tab") {
        const els = Array.from(boxRef.current?.querySelectorAll<HTMLElement>("input:not(:disabled), button:not(:disabled)") ?? []);
        const [first, last] = [els[0], els.at(-1)];
        const at = document.activeElement;
        if (!first || !last || at !== (e.shiftKey ? first : last)) return;
        e.preventDefault();
        (e.shiftKey ? last : first).focus();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      alive.current = false;
      window.removeEventListener("keydown", onKey, true);
      if (opener && document.contains(opener)) opener.focus();
    };
  }, [onClose]);

  const submit = async () => {
    if (busy || !name.trim()) return;
    setBusy(true);
    setError("");
    try {
      await props.onCreate(name.trim());
      if (alive.current) onClose();
    } catch (e) {
      if (!alive.current) return;
      setBusy(false);
      const why = errorText(e);
      setError(`${why.charAt(0).toUpperCase()}${why.slice(1)}.`);
      requestAnimationFrame(() => fieldRef.current?.focus());
    }
  };

  return (
    <div className="unsaved-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={boxRef} className="unsaved-dialog delete-chat-dialog" role="dialog" aria-modal="true" aria-labelledby="job-branch-title" aria-describedby="job-branch-body">
        <h3 id="job-branch-title">
          <span className="confirm-ico">
            <GitBranch size={16} aria-hidden />
          </span>
          {t("jobs.branch.title")}
        </h3>
        <div id="job-branch-body">
          <p>{t("jobs.branch.body", { project: job.project })}</p>
          {job.result?.finished === false ? <p className="job-warn-text">{t("jobs.branch.unfinished")}</p> : null}
          {props.runs ? <p className="job-warn-text">{t("jobs.branch.runs", { n: props.runs })}</p> : null}
        </div>
        <div className="attach-pr-field">
          <label htmlFor="job-branch-name">{t("jobs.branch.name")}</label>
          <input
            id="job-branch-name"
            ref={fieldRef}
            type="text"
            value={name}
            disabled={busy}
            spellCheck={false}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? "job-branch-error" : undefined}
            onChange={(e) => {
              setName(e.target.value);
              if (error) setError("");
            }}
            onKeyDown={(e) => {
              if (e.key !== "Enter") return;
              e.preventDefault();
              void submit();
            }}
          />
          {error ? (
            <p id="job-branch-error" className="attach-pr-error" role="alert">
              {error}
            </p>
          ) : null}
        </div>
        <div className="unsaved-actions">
          <button type="button" className="btn-light" onClick={onClose}>
            {t("common.cancel")}
          </button>
          <button type="button" className="btn-solid" disabled={busy || !name.trim()} onClick={() => void submit()}>
            {t(busy ? "jobs.branch.doing" : "jobs.branch.do")}
          </button>
        </div>
      </div>
    </div>
  );
}
