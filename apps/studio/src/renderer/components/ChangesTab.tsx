import { ChevronRight, Sparkles } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { type ChangesRead, type ChangesScope, splitChanges } from "../chatChanges";
import { useT, type MsgKey } from "../i18n";
import type { Diff } from "../models";
import { languageFor } from "../syntax";
import type { ChangedFileResult, ChatChangedFile } from "../types";
import type { CodeFont } from "./CodeViewer";
import { DiffStat, shownPath, splitPath } from "./DiffCard";
import { DiffPane } from "./DiffPane";

/** The row of the edit the AI made last, which the core's list does not have (yet). No path looks like this. */
const LATEST = "\0latest";

const BADGE = { added: ["A", "new", "explorer.added"], modified: ["M", "mod", "explorer.modified"], deleted: ["D", "gone", "explorer.deleted"] } as const satisfies Record<ChatChangedFile["change"], [string, string, MsgKey]>;

const SCOPES: { id: ChangesScope; label: MsgKey; tip: MsgKey }[] = [
  { id: "chat", label: "changed.all", tip: "changed.allTip" },
  { id: "turn", label: "changed.last", tip: "changed.lastTip" },
];

/**
 * Changes tab (T-372.4): the files the open chat changed, in all or in its last turn, and the diff of the picked one. The
 * list and both versions of a file come from the core. Give it `key={session id}`: what was picked belongs to one chat.
 */
export function ChangesTab(props: {
  sessionId: string;
  /** Folders the edit on the diff card may be in. */
  roots: (string | undefined)[];
  /** Its project, for a chat whose own folder is gone. */
  workspace: string;
  scope: ChangesScope;
  onScope: (s: ChangesScope) => void;
  read: ChangesRead;
  /** The core runs: without it nothing can be read. */
  coreOn: boolean;
  /** A turn runs: what it changes is in the list when it ends. */
  running: boolean;
  /** The edit on the chat's diff card. */
  latest: Diff | null;
  /** It was made in the turn that runs. */
  latestIsNew: boolean;
  /** The user opened that card: go to its file, once. */
  pickLatest: boolean;
  onPicked: () => void;
  code: CodeFont;
  /** Why the AI cannot be asked now; undefined: it can. */
  explainOff?: MsgKey;
  onExplain: () => void;
  /** The file on screen, for "Open File in VS Code". */
  onShown?: (path: string | null) => void;
}) {
  const t = useT();
  const { changes, failed, retry } = props.read;
  const [picked, setPicked] = useState("");
  const [showOthers, setShowOthers] = useState<boolean | null>(null);
  const files = changes?.files ?? [];
  const root = changes?.root;
  const { mine, others } = useMemo(() => splitChanges(changes?.files ?? []), [changes]);
  const othersOpen = showOthers ?? !mine.length;

  const latestPath = props.latest ? shownPath(props.latest.path, [root, ...props.roots]) : "";
  const inList = files.find((f) => f.path.toLowerCase() === latestPath.toLowerCase());
  // While a turn runs the list does not have its edits; outside git, or for a file git ignores, it never will.
  const latest = props.latest && props.scope === "chat" && (props.latestIsNew || (changes !== undefined && !inList)) ? props.latest : null;

  const { pickLatest, onPicked, onScope } = props;
  useEffect(() => {
    if (!pickLatest) return;
    onScope("chat");
    setPicked(LATEST);
    onPicked();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per click on the card
  }, [pickLatest]);

  const wanted = picked === LATEST ? (latest ? LATEST : (inList?.path ?? "")) : picked;
  const shown = files.find((f) => f.path === wanted);
  const current = wanted === LATEST ? LATEST : (shown ?? mine[0] ?? (othersOpen ? others[0] : undefined))?.path ?? (latest ? LATEST : "");
  const file = files.find((f) => f.path === current);
  const [again, setAgain] = useState(0);
  const text = useChangedFile(props.sessionId, props.workspace, props.scope, file, changes, again);
  // The same object while the text is the same: the view keeps its opened parts by it.
  const diff = useMemo<Diff | null>(() => (file && root && text && text !== "failed" && "before" in text ? { path: `${root}/${file.path}`, before: text.before, after: text.after } : null), [file?.path, root, text]);
  const scopes = useRef<HTMLDivElement>(null);

  const path = current === LATEST ? (latest?.path ?? null) : file && root ? `${root}/${file.path}` : null;
  const { onShown } = props;
  useEffect(() => {
    onShown?.(path);
    return () => onShown?.(null);
  }, [onShown, path]);

  const row = (key: string, name: string, f: Pick<ChatChangedFile, "change" | "added" | "removed">) => {
    const at = splitPath(name);
    const badge = BADGE[f.change];
    return (
      <li key={key}>
        <button type="button" className={`changed-row${key === current ? " on" : ""}`} aria-current={key === current ? "true" : undefined} title={name} onClick={() => {
            setPicked(key);
            if (key === current && text === "failed") setAgain((n) => n + 1);
          }}>
          <i className={`diff-badge ${badge[1]}`} aria-label={t(badge[2])}>
            {badge[0]}
          </i>
          <span className="changed-name">{at.name}</span>
          <span className="changed-dir">{key === LATEST ? t("changed.latest") : at.dir.replace(/\/$/, "")}</span>
          {f.added !== undefined ? <DiffStat added={f.added} removed={f.removed ?? 0} /> : null}
        </button>
      </li>
    );
  };

  const empty: MsgKey | null = files.length || latest ? null : !changes ? null : changes.no_git ? "changed.noGit" : props.scope === "turn" ? "changed.noneLast" : "changed.none";
  const kept: MsgKey | null = file?.kept === "mixed" ? "changed.mixed" : file?.kept === "part" ? "changed.part" : null;

  let body;
  if (current === LATEST && latest) body = <DiffPane file={null} fileText="" diff={latest} roots={[root, ...props.roots]} language={languageFor(latest.path)} code={props.code} />;
  else if (file) {
    const say: MsgKey | null =
      file.kept === "gone" ? "changed.gone" : file.kind === "mode" ? "changed.mode" : text === null ? "changed.reading" : text === "failed" ? "changed.failed" : "gone" in text ? "changed.gone" : "binary" in text ? "changed.binary" : "too_big" in text ? "changed.tooBig" : null;
    body = say || !diff ? (
      <p className="changed-say" role="status">
        {t(say ?? "changed.reading")}
      </p>
    ) : (
      <DiffPane
        file={null}
        fileText=""
        diff={diff}
        change={file.change}
        note={kept ? t(kept) : undefined}
        roots={[root]}
        language={languageFor(file.path)}
        code={props.code}
      />
    );
  }

  return (
    <div className="changes-tab">
      <div className="changes-bar">
        <div className="changes-scopes" ref={scopes} role="group" aria-label={t("changed.scope")}>
          {SCOPES.map((s) => (
            <button key={s.id} type="button" className={props.scope === s.id ? "on" : ""} aria-pressed={props.scope === s.id} title={t(s.tip)} onClick={() => props.onScope(s.id)}>
              {t(s.label)}
            </button>
          ))}
        </div>
        {files.length ? (
          <button type="button" className="changes-explain" disabled={props.explainOff !== undefined} title={t(props.explainOff ?? "changed.explainTip")} onClick={props.onExplain}>
            <Sparkles size={14} aria-hidden /> {t("changed.explain")}
          </button>
        ) : null}
      </div>
      {props.running ? <p className="changes-note">{t("changed.running")}</p> : null}
      {failed ? (
        <p className="changes-note" role="alert">
          {t("changed.listFailed")}{" "}
          <button type="button" className="changes-link" onClick={() => {
            // The button goes away with the error: with the focus on nothing, Esc would deny a waiting card.
            scopes.current?.querySelector<HTMLElement>(".on")?.focus();
            retry();
          }}>
            {t("changed.retry")}
          </button>
        </p>
      ) : null}
      {empty ? (
        <div className="changes-empty">
          <strong>{t(empty)}</strong>
          <span>{t(`${empty}Hint` as MsgKey)}</span>
        </div>
      ) : !changes && !failed && !latest ? (
        <p className="changed-say">{t(props.coreOn && props.sessionId ? "changed.reading" : "changed.coreOff")}</p>
      ) : (
        <>
          <ul className="changed-list" aria-label={t("changed.files")}>
            {latest ? row(LATEST, latestPath, { change: latest.before === "" ? "added" : "modified" }) : null}
            {mine.map((f) => row(f.path, f.path, f))}
            {others.length ? (
              <li>
                <button type="button" className="changed-others" aria-expanded={othersOpen} title={t("changed.othersTip")} onClick={() => setShowOthers(!othersOpen)}>
                  <ChevronRight size={14} aria-hidden className={othersOpen ? "open" : ""} />
                  {t("changed.others", { n: others.length })}
                </button>
              </li>
            ) : null}
            {othersOpen ? others.map((f) => row(f.path, f.path, f)) : null}
            {changes?.cut ? <li className="changes-note">{t("changed.cut")}</li> : null}
          </ul>
          <div className="changed-view">{body}</div>
        </>
      )}
    </div>
  );
}

/** Read again and nothing new: what is on screen stays the same object, so its opened parts stay open. */
function sameText(a: ChangedFileResult | "failed", b: ChangedFileResult | "failed"): boolean {
  return a !== "failed" && b !== "failed" && "before" in a && "before" in b && a.before === b.before && a.after === b.after;
}

/** Both versions of the picked file; read again with every new list, showing the old text meanwhile. */
function useChangedFile(sessionId: string, workspace: string, scope: ChangesScope, file: ChatChangedFile | undefined, list: unknown, again: number): ChangedFileResult | "failed" | null {
  const [got, setGot] = useState<{ key: string; text: ChangedFileResult | "failed" } | null>(null);
  const key = file && file.kept !== "gone" && file.kind !== "mode" ? `${scope}:${file.path}` : "";
  useEffect(() => {
    if (!key) return;
    let stale = false;
    const say = (text: ChangedFileResult | "failed") => !stale && setGot((old) => (old && old.key === key && sameText(old.text, text) ? old : { key, text }));
    void window.silence
      .rpc("session.changed_file", { session_id: sessionId, scope, path: key.slice(scope.length + 1), workspace })
      .then((r) => say(r as ChangedFileResult))
      .catch(() => say("failed"));
    return () => {
      stale = true;
    };
  }, [sessionId, workspace, scope, key, list, again]);
  return got && got.key === key ? got.text : null;
}
