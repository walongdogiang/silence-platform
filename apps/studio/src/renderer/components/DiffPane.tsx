import Editor, { DiffEditor, type DiffOnMount, type OnMount } from "@monaco-editor/react";
import { Check, FileCode2, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { summarizeDiff } from "../diffSummary";
import { useT, type MsgKey } from "../i18n";
import { useMonacoTheme } from "../monaco";
import type { Diff } from "../models";
import { pickLine, vscodeTarget } from "../vscodeTarget";
import { DiffStat, shownPath, splitPath } from "./DiffCard";
import { PlaceholderView } from "./PlaceholderView";
import { VsCodeButton } from "./VsCodeButton";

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
  file: string | null;
  fileText: string;
  diff: Diff | null;
  /** Worktree and workspace folders: the header shows the path inside them. */
  roots?: (string | undefined)[];
  language: string;
  onApply?: () => void;
  onReject?: () => void;
  /** Đóng panel (nếu đang có diff chờ duyệt thì chỉ ẩn, thẻ Diff trong chat vẫn còn). */
  onClose?: () => void;
  onReviewTab?: (t: ReviewTab) => void;
  /** Đổi mỗi lần user bấm mở diff từ thẻ trong chat: đưa về tab Changes. */
  showChangesSignal?: number;
  code: CodeView;
  /** Scroll to this line once; a new `n` asks again. */
  reveal?: { line: number; n: number };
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

  const head = shown ? splitPath(shownPath(shown, props.roots ?? [])) : null;
  const isNew = props.diff?.before === "";

  // "Open in VS Code" reads the line from whichever editor is on screen.
  const fileEditor = useRef<Parameters<OnMount>[0] | null>(null);
  const diffEditor = useRef<Parameters<DiffOnMount>[0] | null>(null);
  const target = shown ? vscodeTarget(shown, props.roots ?? []) : null;

  // A `file:12` reference: put the cursor there, once per request. Mount callbacks keep the first
  // render's closure, so this reads refs only.
  const wanted = useRef(props.reveal);
  wanted.current = props.reveal;
  const onDiff = useRef(false);
  onDiff.current = Boolean(props.diff);
  const done = useRef(0);

  function applyReveal() {
    const want = wanted.current;
    if (!want || done.current === want.n) return;
    // A diff editor has no line positions to trust until its diff is computed.
    if (onDiff.current && !diffEditor.current?.getLineChanges()) return;
    const editor = onDiff.current ? diffEditor.current?.getModifiedEditor() : fileEditor.current;
    if (!editor) return;
    done.current = want.n;
    editor.setPosition({ lineNumber: want.line, column: 1 });
    editor.revealLineInCenter(want.line);
  }

  // Runs after the editor's own effect has put the new text in.
  useEffect(applyReveal, [props.reveal?.n, props.fileText, props.diff]);

  function lineInView(): number | undefined {
    const editor = props.diff ? diffEditor.current?.getModifiedEditor() : fileEditor.current;
    const ranges = editor?.getVisibleRanges();
    return pickLine({
      cursor: editor?.getPosition()?.lineNumber,
      top: ranges?.[0]?.startLineNumber,
      bottom: ranges?.[ranges.length - 1]?.endLineNumber,
      firstChange: props.diff ? diffEditor.current?.getLineChanges()?.[0]?.modifiedStartLineNumber : undefined,
    });
  }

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
          <div className="diff-main">
            {head && (
              <div className="diff-filehead">
                <FileCode2 size={15} aria-hidden />
                <span className="diff-path">
                  {head.dir && <span className="dir">{head.dir}</span>}
                  <span className="name">{head.name}</span>
                </span>
                {props.diff && <i className={`diff-badge ${isNew ? "new" : "mod"}`}>{isNew ? "A" : "M"}</i>}
                {sum && <DiffStat added={sum.added} removed={sum.removed} />}
                <span className="diff-filehead-actions">
                  {target && <VsCodeButton root={target.root} path={target.path} line={lineInView} />}
                  {props.diff && props.onReject && (
                    <button type="button" className="perm-btn perm-ghost sm" onClick={props.onReject}>
                      {t("common.reject")}
                    </button>
                  )}
                  {props.diff && props.onApply && (
                    <button type="button" className="perm-btn perm-allow sm" onClick={props.onApply}>
                      <Check size={14} aria-hidden />
                      {t("common.apply")}
                    </button>
                  )}
                </span>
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
                  onMount={(editor) => {
                    diffEditor.current = editor;
                    editor.onDidUpdateDiff(applyReveal);
                    editor.getModifiedEditor().onDidDispose(() => (diffEditor.current = null));
                    applyReveal();
                  }}
                  options={{
                    ...options,
                    readOnly: true,
                    originalEditable: false,
                    renderSideBySide: true,
                    useInlineViewWhenSpaceIsLimited: true,
                    renderOverviewRuler: false,
                    renderMarginRevertIcon: false,
                    ignoreTrimWhitespace: false,
                    hideUnchangedRegions: { enabled: !props.reveal, contextLineCount: 3, minimumLineCount: 3 },
                  }}
                />
              ) : shown ? (
                <Editor
                  height="100%"
                  theme={theme}
                  language={props.language}
                  value={props.fileText}
                  loading={loadingEl}
                  onMount={(editor) => {
                    fileEditor.current = editor;
                    editor.onDidDispose(() => (fileEditor.current = null));
                    applyReveal();
                  }}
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
