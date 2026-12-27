import { FileCode2, Search, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { countRows, diffRows, splitLines, type DiffRow } from "../diffSummary";
import { shortcutLabel, withKeys } from "../appMenu";
import { useT, type MsgKey } from "../i18n";
import type { Diff } from "../models";
import { tooLargeForColours } from "../syntax";
import { vscodeTarget } from "../vscodeTarget";
import { CodeViewer, MAX_ROWS, type CodeFont, type CodeViewerHandle } from "./CodeViewer";
import { DiffStat, shownPath, splitPath } from "./DiffCard";
import { PlaceholderView } from "./PlaceholderView";
import { VsCodeButton } from "./VsCodeButton";

const TAB_LABEL: Record<"changes" | "tests" | "logs", MsgKey> = {
  changes: "review.changes",
  tests: "review.tests",
  logs: "review.logs",
};

type ReviewTab = "changes" | "tests" | "logs";

export function DiffPane(props: {
  file: string | null;
  fileText: string;
  diff: Diff | null;
  /** Worktree and workspace folders: the header shows the path inside them. */
  roots?: (string | undefined)[];
  language: string;
  /** Đóng panel (đang có diff thì chỉ ẩn, thẻ Diff trong chat vẫn còn). */
  onClose?: () => void;
  onReviewTab?: (t: ReviewTab) => void;
  /** Đổi mỗi lần user bấm mở diff từ thẻ trong chat: đưa về tab Changes. */
  showChangesSignal?: number;
  code: CodeFont;
  /** Scroll to this line once; a new `n` asks again. */
  reveal?: { line: number; n: number };
}) {
  const t = useT();
  const [sub, setSub] = useState<ReviewTab>("changes");
  useEffect(() => {
    if (props.showChangesSignal) pick("changes");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.showChangesSignal]);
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

  function pick(t: ReviewTab) {
    setSub(t);
    props.onReviewTab?.(t);
  }

  const head = shown ? splitPath(shownPath(shown, props.roots ?? [])) : null;
  const isNew = diff?.before === "";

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
      <div className="diff-subtabs">
        {(["changes", "tests", "logs"] as const).map((id) => (
          <button key={id} type="button" className={sub === id ? "active" : ""} onClick={() => pick(id)}>
            {t(TAB_LABEL[id])}
            {id === "changes" && diff ? <em> 1</em> : null}
          </button>
        ))}
        {props.onClose && (
          <button
            type="button"
            className="icon-btn diff-close"
            onClick={props.onClose}
            title={t("panel.close")}
            aria-label={t("review.closePanel")}
          >
            <X size={15} />
          </button>
        )}
      </div>

      {sub === "changes" && (
        <div className="diff-body">
          <div className="diff-main">
            {head && (
              <div className="diff-filehead">
                <FileCode2 size={15} aria-hidden />
                <span className="diff-path">
                  {head.dir && <span className="dir">{head.dir}</span>}
                  <span className="name">{head.name}</span>
                </span>
                {diff && <i className={`diff-badge ${isNew ? "new" : "mod"}`}>{isNew ? "A" : "M"}</i>}
                {sum && <DiffStat added={sum.added} removed={sum.removed} />}
                <span className="diff-filehead-actions">
                  {!empty && (
                    <button type="button" className="icon-btn" title={withKeys(t("code.find.open"), "find")} aria-label={t("code.find")} onClick={() => viewer.current?.openFind()}>
                      <Search size={14} aria-hidden />
                    </button>
                  )}
                  {target && <VsCodeButton root={target.root} path={target.path} line={() => viewer.current?.lineInView()} />}
                </span>
              </div>
            )}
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
      )}

      {sub === "tests" && (
        <PlaceholderView title={t("review.tests")} detail={t("review.testsStub")} />
      )}
      {sub === "logs" && (
        <PlaceholderView title={t("review.logs")} detail={t("review.logsStub", { key: shortcutLabel("togglePanel") ?? "" })} />
      )}
    </div>
  );
}
