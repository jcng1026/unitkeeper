/** House-key logo (docs/03-design/brand). Uses the theme accent so it follows light and dark mode. */
export function Logo({ size = 28 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true" style={{ flexShrink: 0 }}>
      <rect width="64" height="64" rx="14" fill="var(--accent)" />
      <path
        d="M9 31.5 20 21l11 10.5V43H9z"
        fill="var(--on-accent)"
        stroke="var(--on-accent)"
        strokeWidth="2"
        strokeLinejoin="round"
      />
      <rect x="17" y="34" width="6" height="9" rx="1" fill="var(--accent)" />
      <rect x="30" y="33" width="25" height="5.5" rx="2.5" fill="var(--on-accent)" />
      <rect x="44" y="37" width="4.5" height="7" rx="1.2" fill="var(--on-accent)" />
      <rect x="50.5" y="37" width="4.5" height="5" rx="1.2" fill="var(--on-accent)" />
    </svg>
  );
}
