import Editor, { DiffEditor } from "@monaco-editor/react";
import { Check, FileCode2, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { summarizeDiff } from "../diffSummary";
import { useT, type MsgKey } from "../i18n";
import { useMonacoTheme } from "../monaco";
import type { Diff } from "../models";
import { DiffStat, splitPath } from "./DiffCard";
import { PlaceholderView } from "./PlaceholderView";

const TAB_LABEL: Record<"changes" | "tests" | "logs", MsgKey> = {
  changes: "review.changes",
  tests: "review.tests",
  logs: "review.logs",
};

/** Font, size and minimap come from Settings → Appearance → Code & terminal. */
export type CodeView = { font: string; size: number; minimap: boolean };

const baseOptions = {
  scrollBeyondLastLine: false,
  automaticLayout: true,
  glyphMargin: false,
  folding: false,
  lineNumbersMinChars: 3,
  renderLineHighlight: "none" as const,
  padding: { top: 8, bottom: 8 },
  overviewRulerBorder: false,
  scrollbar: { verticalScrollbarSize: 6, horizontalScrollbarSize: 6, useShadows: false },
  bracketPairColorization: { enabled: true },
};

/** Viewing a file (not a diff): like VS Code — current line, folding, bracket guides, sticky scroll. Read-only: there is no save yet. */
const fileViewOptions = {
  readOnly: true,
  domReadOnly: true,
  folding: true,
  showFoldingControls: "mouseover" as const,
  renderLineHighlight: "line" as const,
  guides: { bracketPairs: "active" as const, indentation: true },
  stickyScroll: { enabled: true },
  smoothScrolling: true,
};

type ReviewTab = "changes" | "tests" | "logs";

export function DiffPane(props: {
  tree: string[];
  file: string | null;
  fileText: string;
  diff: Diff | null;
  language: string;
  onOpenFile: (path: string) => void;
  onApply?: () => void;
  onReject?: () => void;
  /** Đóng panel (nếu đang có diff chờ duyệt thì chỉ ẩn, thẻ Diff trong chat vẫn còn). */
  onClose?: () => void;
  onReviewTab?: (t: ReviewTab) => void;
  /** Đổi mỗi lần user bấm mở diff từ thẻ trong chat: đưa về tab Changes. */
  showChangesSignal?: number;
  code: CodeView;
}) {
  const t = useT();
  const { font, size, minimap } = props.code;
  const options = useMemo(
    () => ({
      ...baseOptions,
      fontFamily: font,
      fontSize: size,
      lineHeight: Math.round(size * 1.55),
      minimap: { enabled: minimap },
    }),
    [font, size, minimap],
  );
  const [sub, setSub] = useState<ReviewTab>("changes");
  const theme = useMonacoTheme();
  const loadingEl = <div className="placeholder compact">{t("review.loadingEditor")}</div>;
  useEffect(() => {
    if (props.showChangesSignal) pick("changes");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.showChangesSignal]);
  const shown = props.diff?.path ?? props.file;
  const sum = useMemo(
    () => (props.diff ? summarizeDiff(props.diff.before, props.diff.after) : null),
    [props.diff],
  );

  function pick(t: ReviewTab) {
    setSub(t);
    props.onReviewTab?.(t);
  }

  const files = props.diff ? [props.diff.path] : props.tree.slice(0, 40);
  const head = shown ? splitPath(shown) : null;

  return (
    <div className="diff-pane">
      <div className="diff-subtabs">
        {(["changes", "tests", "logs"] as const).map((id) => (
          <button key={id} type="button" className={sub === id ? "active" : ""} onClick={() => pick(id)}>
            {t(TAB_LABEL[id])}
            {id === "changes" && props.diff ? <em> 1</em> : null}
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
          <div className="diff-files">
            {files.map((p) => {
              const { dir, name } = splitPath(p);
              const isDiff = props.diff && p === props.diff.path;
              const isNew = isDiff && props.diff!.before === "";
              return (
                <button
                  key={p}
                  type="button"
                  className={shown === p ? "active" : ""}
                  onClick={() => props.onOpenFile(p)}
                  title={p}
                >
                  <span className="diff-file-name">
                    <span className="name">{name}</span>
                    {dir && <span className="dir">{dir.replace(/\/$/, "")}</span>}
                  </span>
                  {isDiff && sum && <DiffStat added={sum.added} removed={sum.removed} />}
                  {isDiff && <i className={`diff-badge ${isNew ? "new" : "mod"}`}>{isNew ? "A" : "M"}</i>}
                </button>
              );
            })}
            {props.tree.length === 0 && !props.diff && <p className="hint">{t("review.noChanges")}</p>}
          </div>

          <div className="diff-main">
            {head && (
              <div className="diff-filehead">
                <FileCode2 size={15} aria-hidden />
                <span className="diff-path">
                  {head.dir && <span className="dir">{head.dir}</span>}
                  <span className="name">{head.name}</span>
                </span>
                {sum && <DiffStat added={sum.added} removed={sum.removed} />}
                {props.diff && (props.onApply || props.onReject) && (
                  <span className="diff-filehead-actions">
                    {props.onReject && (
                      <button type="button" className="ghost sm" onClick={props.onReject}>
                        {t("common.reject")}
                      </button>
                    )}
                    {props.onApply && (
                      <button type="button" className="primary sm" onClick={props.onApply}>
                        <Check size={14} aria-hidden />
                        {t("common.apply")}
                      </button>
                    )}
                  </span>
                )}
              </div>
            )}
            <div className="diff-editor">
              {props.diff ? (
                <DiffEditor
                  height="100%"
                  theme={theme}
                  language={props.language}
                  original={props.diff.before}
                  modified={props.diff.after}
                  loading={loadingEl}
                  options={{
                    ...options,
                    readOnly: true,
                    originalEditable: false,
                    renderSideBySide: true,
                    useInlineViewWhenSpaceIsLimited: true,
                    renderOverviewRuler: false,
                    renderMarginRevertIcon: false,
                    ignoreTrimWhitespace: false,
                    hideUnchangedRegions: { enabled: true, contextLineCount: 3, minimumLineCount: 3 },
                  }}
                />
              ) : shown ? (
                <Editor
                  height="100%"
                  theme={theme}
                  language={props.language}
                  value={props.fileText}
                  loading={loadingEl}
                  options={{ ...options, ...fileViewOptions }}
                />
              ) : (
                <div className="placeholder compact">{t("review.pickFile")}</div>
              )}
            </div>
          </div>
        </div>
      )}

      {sub === "tests" && (
        <PlaceholderView title={t("review.tests")} detail={t("review.testsStub")} />
      )}
      {sub === "logs" && (
        <PlaceholderView title={t("review.logs")} detail={t("review.logsStub")} />
      )}
    </div>
  );
}
