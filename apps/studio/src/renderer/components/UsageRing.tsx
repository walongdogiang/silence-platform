/** A ring filled to `pct` percent, in the colour of the text around it. */
export function UsageRing(props: { pct: number; size?: number }) {
  const size = props.size ?? 15;
  const r = 5.5;
  const c = 2 * Math.PI * r;
  const frac = Math.min(1, Math.max(0, props.pct / 100));
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden="true">
      <circle cx="8" cy="8" r={r} fill="none" stroke="currentColor" strokeWidth="1.55" opacity="0.22" />
      {frac > 0 ? (
        <circle
          cx="8"
          cy="8"
          r={r}
          fill="none"
          stroke="currentColor"
          strokeWidth="1.55"
          strokeLinecap={frac >= 0.995 ? "butt" : "round"}
          strokeDasharray={`${frac * c} ${c}`}
          transform="rotate(-90 8 8)"
        />
      ) : null}
    </svg>
  );
}
