import { type ReactNode, useEffect, useId, useRef } from "react";

/** A panel that comes up from the bottom (T-327.6). The browser keeps the page behind it still; a tap beside it, Escape or Android's Back closes it. */
export function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const box = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    const d = box.current;
    if (d && !d.open) d.showModal();
    return () => d?.close();
  }, []);
  return (
    <dialog ref={box} className="sheet" aria-labelledby={id} onClose={onClose} onClick={(e) => e.target === box.current && onClose()}>
      <div>
        <h2 id={id}>{title}</h2>
        {children}
      </div>
    </dialog>
  );
}
