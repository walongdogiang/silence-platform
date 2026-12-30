import { type RefObject, useLayoutEffect, useRef } from "react";

/**
 * A part that goes away by itself, with the focus somewhere in its section, hands the focus on (T-388): with the focus on nothing, Esc
 * would deny a waiting approval card. `head` = a control of the part. The section is still in the page when the cleanup runs.
 */
export function useFocusHandOff(head: RefObject<HTMLElement | null>, onLost?: () => void): void {
  const lost = useRef(onLost);
  lost.current = onLost;
  useLayoutEffect(() => {
    const section = head.current?.closest("section");
    return () => {
      if (!section?.contains(document.activeElement)) return;
      queueMicrotask(() => {
        if (!document.activeElement || document.activeElement === document.body) lost.current?.();
      });
    };
  }, [head]);
}
