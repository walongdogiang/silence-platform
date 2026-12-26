// What was changed, on the phone: a file that opens to its diff, for the result of an away job (T-280.10) and a turn of a chat
// (T-327.7), and the page that a long diff gets for itself. The rows are Studio's (`DiffTable`), and wrap.
import { ArrowLeft, ChevronRight, Maximize2 } from "lucide-react";
import { type ReactNode, useEffect, useId, useMemo, useRef, useState } from "react";
import { DiffTable, TokenLine } from "../renderer/components/CodeView";
import { firstRows, type GitPatch, parseGitPatch } from "../renderer/gitPatch";
import type { TurnFiles } from "./chatState";
import type { RemoteClient } from "./client";
import { t } from "./i18n";
import { errorText } from "./jobErrors";
import type { PhoneJobDiff } from "./jobTypes";
import { LookIcon } from "./marks";

/** Rows of a diff at once on its own page. */
const ROWS = 300;
/** Rows of a diff in its place, and how many may stand there before it is cut. */
const FIRST = 14;
export const WHOLE = 24;

const LETTER = { added: "A", modified: "M", deleted: "D" } as const;
export type ChangedFile = { path: string; change: keyof typeof LETTER; added?: number; removed?: number; kind?: "symlink" | "mode" };

export const Counts = ({ added, removed }: { added: number; removed: number }) => (
  <>
    <span className="add">+{added}</span> <span className="del">−{removed}</span>
  </>
);

/** `git`'s text as rows, or null: it does not add up to what the core counted, and is never shown as if it were whole. */
export function wholePatch(diff: string, file: Pick<ChangedFile, "added" | "removed" | "kind">): GitPatch | null {
  const patch = parseGitPatch(diff);
  if (!patch) return null;
  return patch.binary || file.kind === "symlink" || file.added === undefined || (patch.added === file.added && patch.removed === file.removed) ? patch : null;
}

const rowsOf = (patch: GitPatch) => patch.hunks.reduce((n, h) => n + h.rows.length, 0);
export const isLong = (patch: GitPatch): boolean => rowsOf(patch) > WHOLE;

/** The rows in their place: all of a short one, the beginning of a long one. */
export const PatchStart = ({ patch }: { patch: GitPatch }) => <DiffTable hunks={isLong(patch) ? firstRows(patch.hunks, FIRST).hunks : patch.hunks} lang="plaintext" />;

/** A page over the page. Android's Back and Escape close it. What stands under the last row (`children`) is reached only past it. */
export function FullScreen({ path, patch, all, onClose, children }: { path: string; patch: GitPatch; /** Every row at once. */ all?: boolean; onClose: () => void; children?: ReactNode }) {
  const box = useRef<HTMLDialogElement>(null);
  const id = useId();
  const [max, setMax] = useState(ROWS);
  const cut = useMemo(() => firstRows(patch.hunks, all ? Infinity : max), [patch, max, all]);
  useEffect(() => {
    const d = box.current;
    if (d && !d.open) d.showModal();
    return () => d?.close();
  }, []);
  return (
    <dialog ref={box} className="full" aria-labelledby={id} onClose={onClose}>
      <div className="top">
        <button className="icon" onClick={onClose} aria-label={t("back")}>
          <ArrowLeft size={22} aria-hidden />
        </button>
        <h2 id={id}>
          <TokenLine text={path} />
        </h2>
        <span className="small">
          <Counts added={patch.added} removed={patch.removed} />
        </span>
      </div>
      <DiffTable hunks={cut.hunks} lang="plaintext" />
      <div className="end">
        {cut.rest > 0 && <button onClick={() => setMax((n) => n + 1000)}>{t("job.showMore", { n: cut.rest })}</button>}
        {children}
      </div>
    </dialog>
  );
}

/** One changed file; its changes come when it is opened. `tag`: why it is worth a look. */
export function FileRow({ file, tag, load }: { file: ChangedFile; tag?: string; load: () => Promise<PhoneJobDiff> }) {
  const [open, setOpen] = useState(false);
  const [got, setGot] = useState<{ res?: PhoneJobDiff; error?: string } | null>(null);
  const ask = () => {
    setGot(null);
    load().then(
      (res) => setGot({ res }),
      (e: unknown) => setGot({ error: errorText(e) }),
    );
  };
  return (
    <div className="file">
      <button
        aria-expanded={open}
        onClick={() => {
          if (!open && !got?.res) ask();
          setOpen(!open);
        }}
      >
        <span className={`letter ${file.change}`} title={t(`jobs.file.${file.change}`)}>
          {LETTER[file.change]}
        </span>
        <span className="path">
          <TokenLine text={file.path} />
          {tag && <span className="muted small"> · {tag}</span>}
        </span>
        {file.added !== undefined && (
          <span className="small">
            <Counts added={file.added} removed={file.removed ?? 0} />
          </span>
        )}
      </button>
      {open && (
        <div className="changes">
          {file.kind && <p className="muted">{t(`jobs.file.${file.kind}`)}</p>}
          {!got ? (
            <p className="muted">{t("loading")}</p>
          ) : got.res ? (
            <Changes res={got.res} file={file} />
          ) : (
            <p className="err" role="alert">
              {t("jobs.file.failed", { error: got.error ?? "" })} <button onClick={ask}>{t("jobs.retry")}</button>
            </p>
          )}
        </div>
      )}
    </div>
  );
}

function Changes({ res, file }: { res: PhoneJobDiff; file: ChangedFile }) {
  const [full, setFull] = useState(false);
  const patch = useMemo(() => (res.diff ? wholePatch(res.diff, file) : null), [res, file]);
  const note = (text: string) => <p className="muted">{text}</p>;
  if (res.secret_file) return note(t("job.secretFile"));
  if (res.too_big) return note(t("job.tooBig"));
  if (res.gone) return note(t("edits.gone"));
  if (!patch) return note(t("jobs.file.unreadable"));
  if (patch.binary) return note(t("jobs.file.binary"));
  if (!patch.hunks.length) return file.kind ? null : note(t("jobs.file.empty"));
  return (
    <>
      {res.masked && note(t("job.masked"))}
      <PatchStart patch={patch} />
      {isLong(patch) && (
        <button onClick={() => setFull(true)}>
          <Maximize2 size={16} aria-hidden /> {t("edits.full")}
        </button>
      )}
      {full && <FullScreen path={file.path} patch={patch} onClose={() => setFull(false)} />}
    </>
  );
}

const WHY = ["runs", "packages", "tests", "deleted"] as const;

/** What a turn of a chat changed: one line, and above it what the core found worth a look. Neither shows code before the user wants it. */
export function TurnEdits({ client, chat, edits }: { client: RemoteClient; chat: string; edits: TurnFiles }) {
  const { files, total, look } = edits;
  const said = WHY.filter((w) => look?.[w]).map((w) => t(look![w] === 1 ? `look.${w}1` : `look.${w}`, { n: look![w]! }));
  // Those first; `index` is the place the core knows them by.
  const list = files.map((file, index) => ({ file, index })).sort((a, b) => Number(!a.file.why) - Number(!b.file.why) || a.index - b.index);
  return (
    <div>
      {said.length > 0 && (
        <p className="look">
          <LookIcon /> <span>{t("look.title", { what: said.join(" · ") })}</span>
        </p>
      )}
      <details className="edits">
        <summary>
          {t(total === 1 ? "job.edited1" : "job.edited", { n: total })} {edits.added !== undefined && <Counts added={edits.added} removed={edits.removed ?? 0} />} <ChevronRight size={16} aria-hidden />
        </summary>
        {list.map(({ file, index }) => (
          <FileRow key={index} file={file} tag={file.why && t(`look.tag.${file.why}`)} load={() => client.call<PhoneJobDiff>("session.turn_diff", { session_id: chat, turn: edits.turn, index })} />
        ))}
        {total > files.length && <p className="muted">{t("job.moreFiles", { n: total - files.length })}</p>}
      </details>
    </div>
  );
}
