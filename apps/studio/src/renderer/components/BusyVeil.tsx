import { useEffect, useRef, useState } from "react";
import { useT } from "../i18n";

/** Said only when it takes longer than this. */
const SAY_AFTER_MS = 400;
/** An AI's CLI can start and never answer: from here on the user can load the window again. Turns go on in the core. */
const WAY_OUT_AFTER_MS = 12_000;

/**
 * Over the whole window while something must end in the chat on the screen (T-372.3): it takes every click and key, and has the
 * focus, so neither a chat nor a card behind it gets them.
 */
export function BusyVeil(props: { label: string; onReload: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const t = useT();
  const [said, setSaid] = useState(false);
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    ref.current?.focus();
    const say = window.setTimeout(() => setSaid(true), SAY_AFTER_MS);
    let out = 0;
    // Not while the question above the veil is read: that wait is the user's own, and it has the focus.
    const arm = () => {
      out = window.setTimeout(() => (document.querySelector(".repo-trust") ? arm() : setSlow(true)), WAY_OUT_AFTER_MS);
    };
    arm();
    const stop = (e: KeyboardEvent) => {
      // The question about the repo's config comes in the middle of opening a chat, and stands above the veil.
      if (document.querySelector(".repo-trust")) return;
      // Its own button.
      if ((e.target as Element).closest?.(".busy-veil button") && (e.key === "Enter" || e.key === " ")) return;
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener("keydown", stop, true);
    return () => {
      window.clearTimeout(say);
      window.clearTimeout(out);
      window.removeEventListener("keydown", stop, true);
    };
  }, []);
  return (
    <div ref={ref} className="busy-veil" role="dialog" aria-modal="true" aria-label={props.label} aria-busy="true" tabIndex={-1}>
      {said ? (
        <span>
          {props.label}
          {slow ? (
            <button type="button" className="btn-light" autoFocus onClick={props.onReload}>
              {t("veil.reload")}
            </button>
          ) : null}
        </span>
      ) : null}
    </div>
  );
}
