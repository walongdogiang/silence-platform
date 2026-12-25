import { useLayoutEffect, useRef } from "react";

/** A text box as high as what is in it, up to a few lines. */
export function GrowingText({ value, onChange, placeholder, disabled }: { value: string; onChange: (v: string) => void; placeholder: string; disabled?: boolean }) {
  const box = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`; // `max-height` in the styles
  }, [value]);
  return <textarea ref={box} rows={1} value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} aria-label={placeholder} disabled={disabled} />;
}
