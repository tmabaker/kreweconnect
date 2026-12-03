/**
 * BenchmarkMark: the KreweBenchmark badge. Ascending bars under the Krewe
 * fleur de lis, in Krewe purple and gold, matching the product logo.
 */

export function BenchmarkGlyph({ size = 20 }: { size?: number }) {
  return (
    <svg viewBox="0 0 32 32" width={size} height={size} aria-hidden="true" focusable="false">
      <rect x="4" y="19" width="6" height="9" rx="1.2" fill="currentColor" opacity="0.75" />
      <rect x="13" y="14" width="6" height="14" rx="1.2" fill="currentColor" opacity="0.9" />
      <rect x="22" y="9" width="6" height="19" rx="1.2" fill="currentColor" />
      <path
        fill="currentColor"
        d="M16 1.5c.8 1.6 2.2 3 2.2 4.6 0 1.1-.6 1.9-1.4 2.5l1.9 1.1c1.4-.6 2.7-.3 3.8.5-1.4.3-2.4 1.1-3 2.2l-1.1-1.9c.3 1.1 0 2.4-.8 3.5 0-1.6-.8-3-1.6-3.8-.8.8-1.6 2.2-1.6 3.8-.8-1.1-1.1-2.4-.8-3.5l-1.1 1.9c-.6-1.1-1.6-1.9-3-2.2 1.1-.8 2.4-1.1 3.8-.5l1.9-1.1c-.8-.6-1.4-1.4-1.4-2.5 0-1.6 1.4-3 2.2-4.6z"
      />
    </svg>
  );
}

/** Round badge for page headers: gold glyph on Krewe purple, gold ring. */
export function BenchmarkMark({ size = 44 }: { size?: number }) {
  return (
    <span
      role="img"
      aria-label="KreweBenchmark"
      style={{
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        width: size,
        height: size,
        flexShrink: 0,
        borderRadius: "50%",
        background: "linear-gradient(160deg, #5B2D8E 0%, #5B2D8E 62%, #1B6B3A 100%)",
        border: "2px solid #D4A843",
        color: "#E8C76A",
      }}
    >
      <BenchmarkGlyph size={Math.round(size * 0.58)} />
    </span>
  );
}
