import { useEffect, useRef, useState } from "react";

/** Said only when it takes longer than this. */
const SAY_AFTER_MS = 400;

/**
 * Over the whole window while something must end in the chat on the screen (T-372.3): it takes every click and key, and has the
 * focus, so neither a chat nor a card behind it gets them. It goes only when the core has answered: with no way to dismiss it,
 * as what it waits for would go on behind the user's back. The window's own buttons stay above it (`styles.css`).
 */
export function BusyVeil(props: { label: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [said, setSaid] = useState(false);
  useEffect(() => {
    ref.current?.focus();
    const id = window.setTimeout(() => setSaid(true), SAY_AFTER_MS);
    const stop = (e: KeyboardEvent) => {
      // The question about the repo's config comes in the middle of opening a chat, and stands above the veil.
      if (document.querySelector(".repo-trust")) return;
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener("keydown", stop, true);
    return () => {
      window.clearTimeout(id);
      window.removeEventListener("keydown", stop, true);
    };
  }, []);
  return (
    <div ref={ref} className="busy-veil" role="dialog" aria-modal="true" aria-label={props.label} aria-busy="true" tabIndex={-1}>
      {said ? <span>{props.label}</span> : null}
    </div>
  );
}
