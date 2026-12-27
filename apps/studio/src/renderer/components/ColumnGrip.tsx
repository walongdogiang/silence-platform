import { useEffect, useRef, useState } from "react";

/**
 * Drag handle on the inner edge of a side column (T-372.1): drag, ← → by 20px, double-click for the default width.
 * `edge` = the side of the column it sits on; the column is its parent element.
 */
export function ColumnGrip(props: { edge: "left" | "right"; label: string; title: string; width: number; onResize: (width: number) => void; onReset: () => void }) {
  const [dragging, setDragging] = useState(false);
  const pointer = useRef<number | null>(null);
  // The column can go away under the pointer: Preview must not stay hidden.
  useEffect(
    () => () => {
      if (pointer.current !== null) delete document.body.dataset.paneDrag;
    },
    [],
  );
  const end = (id: number) => {
    if (pointer.current !== id) return;
    pointer.current = null;
    delete document.body.dataset.paneDrag;
    setDragging(false);
  };
  return (
    <div
      className={`column-grip ${props.edge}${dragging ? " on" : ""}`}
      role="separator"
      aria-orientation="vertical"
      aria-label={props.label}
      aria-valuenow={props.width}
      tabIndex={0}
      title={props.title}
      onDoubleClick={props.onReset}
      onKeyDown={(e) => {
        const step = e.key === "ArrowLeft" ? -20 : e.key === "ArrowRight" ? 20 : 0;
        if (!step) return;
        e.preventDefault();
        props.onResize(props.width + (props.edge === "right" ? step : -step));
      }}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        pointer.current = e.pointerId;
        e.currentTarget.setPointerCapture(e.pointerId);
        // The native Preview page would swallow the pointer once it passes over it: hide it while dragging.
        document.body.dataset.paneDrag = "1";
        setDragging(true);
      }}
      onPointerMove={(e) => {
        const column = e.currentTarget.parentElement;
        if (pointer.current !== e.pointerId || !column) return;
        const box = column.getBoundingClientRect();
        props.onResize(props.edge === "right" ? e.clientX - box.left : box.right - e.clientX);
      }}
      onPointerUp={(e) => end(e.pointerId)}
      onPointerCancel={(e) => end(e.pointerId)}
    />
  );
}
