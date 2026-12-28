import { ArrowLeft, FileCode2, Search } from "lucide-react";
import { useMemo, useRef } from "react";
import { countRows, diffRows, splitLines, type DiffRow } from "../diffSummary";
import { withKeys } from "../appMenu";
import { useT } from "../i18n";
import type { Diff } from "../models";
import { tooLargeForColours } from "../syntax";
import { vscodeTarget } from "../vscodeTarget";
import { CodeViewer, MAX_ROWS, type CodeFont, type CodeViewerHandle } from "./CodeViewer";
import { DiffStat, shownPath, splitPath } from "./DiffCard";
import { VsCodeButton } from "./VsCodeButton";

/** One file, or the diff of one, read-only: the Files and Changes tabs. */
export function DiffPane(props: {
  file: string | null;
  fileText: string;
  diff: Diff | null;
  /** Worktree and workspace folders: the header shows the path inside them. */
  roots?: (string | undefined)[];
  language: string;
  /** What became of the file; without it a diff from nothing is a new file. */
  change?: "added" | "modified" | "deleted";
  /** Something to know about this diff, above the code. */
  note?: string;
  /** Back to the file tree, when it has no room next to the file. */
  onBack?: () => void;
  code: CodeFont;
  /** Scroll to this line once; a new `n` asks again. */
  reveal?: { line: number; n: number };
}) {
  const t = useT();
  const shown = props.diff?.path ?? props.file;
  const { diff, fileText } = props;
  const all = useMemo<DiffRow[]>(
    () => (diff ? diffRows(diff.before, diff.after) : splitLines(fileText).map((text, i) => ({ kind: "ctx", text, newNo: i + 1 }))),
    [diff, fileText],
  );
  const rows = useMemo(() => (all.length > MAX_ROWS ? all.slice(0, MAX_ROWS) : all), [all]);
  const plain = useMemo(() => (diff ? [diff.before, diff.after] : [fileText]).some(tooLargeForColours), [diff, fileText]);
  const sum = diff ? countRows(all) : null;
  const viewer = useRef<CodeViewerHandle>(null);
  const revealed = useRef(0);

  const head = shown ? splitPath(shownPath(shown, props.roots ?? [])) : null;
  const change = props.change ?? (diff?.before === "" ? "added" : "modified");

  const target = shown ? vscodeTarget(shown, props.roots ?? []) : null;
  const same = sum !== null && sum.added + sum.removed === 0;
  const empty = !shown ? t("review.pickFile") : same ? t("diff.noContentChange") : !all.length ? t("code.empty") : null;
  const note = all.length > MAX_ROWS ? t("code.cutRows", { n: MAX_ROWS.toLocaleString("en") }) : plain && props.language !== "plaintext" ? t("code.noColors") : null;

  return (
    <div
      className="diff-pane"
      onKeyDown={(e) => {
        if (!e.ctrlKey || e.shiftKey || e.altKey || e.code !== "KeyF" || !viewer.current) return;
        e.preventDefault();
        viewer.current.openFind();
      }}
    >
      <div className="diff-body">
        <div className="diff-main">
          {head && (
            <div className="diff-filehead">
              {props.onBack ? (
                <button type="button" className="icon-btn diff-back" title={t("files.back")} onClick={props.onBack}>
                  <ArrowLeft size={15} aria-hidden />
                </button>
              ) : null}
              <FileCode2 size={15} aria-hidden />
              <span className="diff-path">
                {head.dir && <span className="dir">{head.dir}</span>}
                <span className="name">{head.name}</span>
              </span>
              {diff && <i className={`diff-badge ${change === "added" ? "new" : change === "deleted" ? "gone" : "mod"}`}>{change === "added" ? "A" : change === "deleted" ? "D" : "M"}</i>}
              {sum && <DiffStat added={sum.added} removed={sum.removed} />}
              <span className="diff-filehead-actions">
                {!empty && (
                  <button type="button" className="icon-btn" title={withKeys(t("code.find.open"), "find")} aria-label={t("code.find")} onClick={() => viewer.current?.openFind()}>
                    <Search size={14} aria-hidden />
                  </button>
                )}
                {target && change !== "deleted" && <VsCodeButton root={target.root} path={target.path} line={() => viewer.current?.lineInView()} />}
              </span>
            </div>
          )}
          {props.note ? <p className="code-note">{props.note}</p> : null}
          {note && !empty ? <p className="code-note">{note}</p> : null}
          <div className="diff-editor">
            {empty ? (
              <div className="placeholder compact">{empty}</div>
            ) : (
              <CodeViewer
                // Another file starts at its top; the same file read again keeps its place.
                key={`${diff ? "diff" : "file"}:${shown}`}
                ref={viewer}
                rows={rows}
                diff={Boolean(diff)}
                lang={props.language}
                plain={plain}
                label={t("code.view", { path: head!.name })}
                font={props.code.font}
                size={props.code.size}
                reveal={props.reveal}
                revealed={revealed}
              />
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
