/** The tick of the chosen row in the menus under the box: blue, a little bolder than the icons around it. */
export function MenuCheck(props: { size?: number }) {
  const size = props.size ?? 14;
  return (
    <svg className="mode-check" width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M1.8 7.6 6.5 13.4 14.3 2.7" />
    </svg>
  );
}
