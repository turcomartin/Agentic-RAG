/**
 * The Lupi mark: a magnifying lens with an orange handle and a green spark.
 * Colours come from CSS variables so it follows the active theme.
 * `inverse` swaps the outline colour for use on the dark nav rail.
 */
export function LupiMark({
  size = 34,
  label,
  scanning = false,
  inverse = false,
}: {
  size?: number;
  label?: string;
  scanning?: boolean;
  inverse?: boolean;
}) {
  const ink = inverse ? "var(--logo-ink-inverse)" : "var(--logo-ink)";
  const a11y = label
    ? { role: "img" as const, "aria-label": label }
    : { "aria-hidden": true as const };
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" fill="none" {...a11y}>
      <g className={scanning ? "lupi-scan" : undefined}>
        <path d="M20.5 20.5l7 7" stroke={ink} strokeWidth="7" strokeLinecap="round" />
        <path d="M20.5 20.5l7 7" stroke="var(--accent)" strokeWidth="3.6" strokeLinecap="round" />
        <circle cx="13" cy="13" r="10.5" fill={ink} />
        <circle cx="13" cy="13" r="8.8" fill="var(--logo-lens)" />
        <circle cx="13" cy="13" r="6.6" fill="#DCE7FF" />
        <path d="M9 12a4.5 4.5 0 0 1 3.5-4" stroke="#FFFFFF" strokeWidth="2.2" strokeLinecap="round" />
      </g>
      <path
        d="M27 1.5l1 2.5 2.5 1-2.5 1-1 2.5-1-2.5-2.5-1 2.5-1z"
        fill="var(--success)"
      />
    </svg>
  );
}

/** The agent's avatar tile used beside each agent turn. */
export function AgentAvatar({ scanning = false, small = false }: { scanning?: boolean; small?: boolean }) {
  return (
    <span className={small ? "agent-avatar agent-avatar--sm" : "agent-avatar"} role="img" aria-label="Lupi">
      <LupiMark size={small ? 20 : 26} scanning={scanning} />
    </span>
  );
}
