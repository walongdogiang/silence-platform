import { useEffect, useRef, type ReactNode } from "react";
import { useT } from "../i18n";

/** From this width the tree and the file stand side by side; below it the file takes the tree's place. */
export const FILES_WIDE = 700;

/**
 * Files tab (T-372.4): the file tree and the file picked in it. The tree stays mounted under the file, so its filter, open
 * folders and place are there when the user goes back.
 */
export function FilesTab(props: { width: number; file: string | null; tree: ReactNode; view: ReactNode }) {
  const t = useT();
  const box = useRef<HTMLDivElement>(null);
  const wide = props.width >= FILES_WIDE;
  const treeShown = wide || props.file === null;
  const before = useRef(treeShown);
  // What had the focus is hidden or gone: with the focus on nothing, Esc would deny a waiting approval card.
  useEffect(() => {
    if (before.current === treeShown) return;
    before.current = treeShown;
    const at = document.activeElement;
    if (at !== document.body && at?.checkVisibility()) return;
    box.current?.querySelector<HTMLElement>(treeShown ? ".explorer-list, .explorer-filter input" : ".diff-back")?.focus();
  }, [treeShown]);
  return (
    <div className={`files-tab${wide ? " wide" : ""}`} ref={box}>
      <div className="files-tree" hidden={!treeShown}>
        {props.tree}
      </div>
      {props.file !== null ? <div className="files-view">{props.view}</div> : wide ? <p className="changed-say">{t("review.pickFile")}</p> : null}
    </div>
  );
}
