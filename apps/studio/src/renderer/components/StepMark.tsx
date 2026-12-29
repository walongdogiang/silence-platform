// The round marks of a list of steps, in Studio and in the phone app (T-396): one circle of 14 px with a line of 1.5 px, so they line up.
const R = 6.25;
/** Each dash with its round ends covers this much; 12 degrees stay open. Wider gaps read as dots, not as a circle. */
const DASH = 33 - (1.5 / R) * (180 / Math.PI);

const at = (deg: number) => {
  const a = (deg * Math.PI) / 180;
  return `${(7 + R * Math.cos(a)).toFixed(2)} ${(7 + R * Math.sin(a)).toFixed(2)}`;
};
const DASHES = Array.from({ length: 8 }, (_, k) => `M${at(k * 45 - DASH / 2)}A${R} ${R} 0 0 1 ${at(k * 45 + DASH / 2)}`).join("");

/** `next`: not begun, a dashed circle. `paused`: begun, and nothing works on it now, a circle with three dots. */
export function StepMark({ kind, size = 14 }: { kind: "next" | "paused"; size?: number }) {
  return (
    <svg className={`step-mark ${kind}`} width={size} height={size} viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" aria-hidden="true">
      {kind === "next" ? (
        <path d={DASHES} />
      ) : (
        <>
          <circle cx="7" cy="7" r={R} />
          <path d="M4.2 7h.01M7 7h.01M9.8 7h.01" strokeWidth={1.7} />
        </>
      )}
    </svg>
  );
}
