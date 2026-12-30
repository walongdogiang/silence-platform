import { ChevronRight } from "lucide-react";
import { useState, type ReactNode, type Ref } from "react";

export function savedOpen(key: string, byDefault: boolean): boolean {
  try {
    const v = localStorage.getItem(key);
    return v === null ? byDefault : v !== "0";
  } catch {
    return byDefault;
  }
}

export function saveOpen(key: string, open: boolean): void {
  try {
    localStorage.setItem(key, open ? "1" : "0");
  } catch {
    /* private mode: only this window remembers */
  }
}

/** One part of the open chat's block (`ChatOverview`). Folded or not is kept for all chats; folded, `brief` says the least there is to know. */
export function OverviewSection(props: { storageKey: string; title: string; brief: ReactNode; className?: string; folded?: boolean; headRef?: Ref<HTMLButtonElement>; onToggle?: (open: boolean) => void; children: ReactNode }) {
  const [open, setOpen] = useState(() => savedOpen(props.storageKey, !props.folded));
  function toggle() {
    props.onToggle?.(!open);
    setOpen(!open);
    saveOpen(props.storageKey, !open);
  }
  return (
    <section className={props.className} aria-label={props.title}>
      <button ref={props.headRef} type="button" className={`history-group history-group-toggle${open ? " open" : ""}`} aria-expanded={open} onClick={toggle}>
        <ChevronRight size={12} />
        {props.title}
        {open ? null : <span className="overview-brief">{props.brief}</span>}
      </button>
      {open ? props.children : null}
    </section>
  );
}
