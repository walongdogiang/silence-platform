import { ChevronRight } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { firstRows, parseGitPatch } from "../../gitPatch";
import { useT, type MsgKey } from "../../i18n";
import { languageFor } from "../../syntax";
import type { JobDiffResult, JobFileChange, JobWatchFile } from "../../types";
import { DiffTable, TokenLine } from "../CodeView";
import { errorText } from "./useJobs";

/** Files opened by themselves: the first few, when they are short. */
const OPEN_FILES = 5;
const OPEN_LINES = 300;
const FILES_SHOWN = 200;
const ROWS_SHOWN = 1000;
const BADGE = { added: "A", modified: "M", deleted: "D" } as const;

/** The changed files of a result. Each file's changes come from the core when it is opened (`job.diff`). */
export function JobDiff(props: { id: string; commit: string; files: JobFileChange[]; watch: JobWatchFile[] }) {
  const t = useT();
  const [all, setAll] = useState(false);
  const why = useMemo(() => new Map(props.watch.map((w) => [w.path, w.why])), [props.watch]);
  const shown = all ? props.files : props.files.slice(0, FILES_SHOWN);
  return (
    <section aria-label={t("jobs.files", { n: props.files.length })}>
      <h3 className="job-h">{t("jobs.files", { n: props.files.length })}</h3>
      <ul className="job-files">
        {shown.map((f, i) => (
          <FileRow key={`${props.commit}:${i}`} id={props.id} index={i} file={f} why={why.get(f.path)} open={i < OPEN_FILES && f.added + f.removed <= OPEN_LINES} />
        ))}
      </ul>
      {shown.length < props.files.length ? (
        <button type="button" className="btn-light" onClick={() => setAll(true)}>
          {t("jobs.files.more", { n: props.files.length - shown.length })}
        </button>
      ) : null}
    </section>
  );
}

function FileRow(props: { id: string; index: number; file: JobFileChange; why?: JobWatchFile["why"]; open: boolean }) {
  const t = useT();
  const { id, index, file } = props;
  const [open, setOpen] = useState(props.open);
  const [got, setGot] = useState<{ res?: JobDiffResult; error?: string } | null>(null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => void (alive.current = false);
  }, []);
  const load = useCallback(() => {
    setGot(null);
    window.silence.rpc("job.diff", { id, index }).then(
      (r) => alive.current && setGot({ res: r as JobDiffResult }),
      (e: unknown) => alive.current && setGot({ error: errorText(e) }),
    );
  }, [id, index]);
  const wanted = open && got === null;
  useEffect(() => {
    if (wanted) load();
    // Once per opening without an answer; "Try again" calls `load` itself.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wanted]);

  const slash = file.path.lastIndexOf("/") + 1;
  const what = t(`jobs.file.${file.change}`);
  return (
    <li className="job-file">
      <button type="button" className="job-file-head" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        <ChevronRight size={14} aria-hidden className="job-chevron" />
        <i className={`diff-badge ${file.change === "added" ? "new" : file.change === "deleted" ? "gone" : "mod"}`} title={what} aria-label={what}>
          {BADGE[file.change]}
        </i>
        <span className="job-file-path">
          {slash ? (
            <span className="dir">
              <TokenLine text={file.path.slice(0, slash)} />
            </span>
          ) : null}
          <TokenLine text={file.path.slice(slash)} />
        </span>
        {props.why ? <span className="job-tag">{t(`jobs.tag.${props.why}`)}</span> : null}
        <span className="diff-stat">
          <span className="add">+{file.added}</span>
          <span className="del">−{file.removed}</span>
        </span>
      </button>
      {open ? (
        <div className="job-file-body">
          {file.kind ? <p className="job-file-note">{t(`jobs.file.${file.kind}`)}</p> : null}
          {!got ? (
            <p className="job-file-note">{t("common.loading")}</p>
          ) : got.error !== undefined ? (
            <p className="job-file-note bad" role="alert">
              {t("jobs.file.failed", { error: got.error })}{" "}
              <button type="button" className="link-btn" onClick={load}>
                {t("jobs.retry")}
              </button>
            </p>
          ) : (
            <Changes res={got.res!} file={file} />
          )}
        </div>
      ) : null}
    </li>
  );
}

function Changes(props: { res: JobDiffResult; file: JobFileChange }) {
  const t = useT();
  const { res, file } = props;
  const [max, setMax] = useState(ROWS_SHOWN);
  const patch = useMemo(() => (res.diff ? parseGitPatch(res.diff) : null), [res]);
  const cut = useMemo(() => (patch ? firstRows(patch.hunks, max) : null), [patch, max]);
  const note = (key: MsgKey) => <p className="job-file-note">{t(key)}</p>;
  if (res.too_big) return note("jobs.file.tooBig");
  // The counts come from git by another way: a diff that does not add up is not shown as if it were whole.
  // (A file that became a link is two parts, which git counts as one.)
  if (!patch || !cut || (!patch.binary && file.kind !== "symlink" && (patch.added !== file.added || patch.removed !== file.removed))) return note("jobs.file.unreadable");
  if (patch.binary) return note("jobs.file.binary");
  if (!patch.hunks.length) return file.kind ? null : note("jobs.file.empty");
  return (
    <>
      <DiffTable hunks={cut.hunks} lang={languageFor(file.path)} />
      {cut.rest ? (
        <button type="button" className="job-plain-btn job-rest" onClick={() => setMax(Infinity)}>
          {t("jobs.file.rest", { n: cut.rest })}
        </button>
      ) : null}
    </>
  );
}
