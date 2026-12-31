import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ChevronDown, Folder, FolderOpen } from "lucide-react";
import { MenuCheck } from "./MenuCheck";
import { fitMenu } from "../fitMenu";
import { useT } from "../i18n";
import { folderName } from "../chatList";

/** Project of a new chat (T-372.16), first in the row under the box; gone once the chat has a message. What is typed stays. */
export function ProjectMenu(props: { projects: string[]; open: string; onPick: (dir: string) => void; onOther: () => void }) {
  const t = useT();
  const [shown, setShown] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!shown) return;
    const onDoc = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setShown(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setShown(false);
    document.addEventListener("mousedown", onDoc);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDoc);
      document.removeEventListener("keydown", onKey);
    };
  }, [shown]);
  const menu = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState<number>();
  // Below the box there may be little room: the projects scroll, and "Open another folder…" stays in sight.
  useLayoutEffect(() => {
    const fit = () => setHeight(menu.current ? Math.max(140, window.innerHeight - 8 - menu.current.getBoundingClientRect().top) : undefined);
    fitMenu(menu.current);
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, [shown]);
  const pick = (what: () => void) => () => {
    setShown(false);
    what();
  };
  return (
    <div className="mode-dd project-dd" ref={ref}>
      <button type="button" className="mode-trigger project-trigger" aria-haspopup="menu" aria-expanded={shown} aria-label={t("project.label", { name: folderName(props.open) })} data-tip={t("project.tip")} onClick={() => setShown((v) => !v)}>
        <Folder size={14} />
        <span>{folderName(props.open)}</span>
        <ChevronDown size={12} className={shown ? "mode-chev open" : "mode-chev"} />
      </button>
      {shown ? (
        <div ref={menu} className="mode-menu project-menu" style={{ maxHeight: height }} role="menu" aria-label={t("project.tip")}>
          <div className="project-list">
          {props.projects.map((dir) => (
            <button key={dir} type="button" role="menuitemradio" aria-checked={dir === props.open} className={`mode-item noted${dir === props.open ? " active" : ""}`} title={dir} onClick={pick(() => props.onPick(dir))}>
              <Folder size={14} />
              <span>
                {folderName(dir)}
                <small className="path">{dir}</small>
              </span>
              {dir === props.open ? <MenuCheck size={13} /> : <span />}
            </button>
          ))}
          </div>
          <button type="button" role="menuitem" className="mode-item" onClick={pick(props.onOther)}>
            <FolderOpen size={14} />
            <span>{t("project.other")}</span>
            <span />
          </button>
        </div>
      ) : null}
    </div>
  );
}
