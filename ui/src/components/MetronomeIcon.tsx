// Metronome glyph in the style of the lucide icons (lucide has none).
export function MetronomeIcon({
  size = 18,
  strokeWidth = 1.8,
  className,
}: {
  size?: number;
  strokeWidth?: number;
  className?: string;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <path d="M9.2 3h5.6l4.2 17.5a1.2 1.2 0 0 1-1.2 1.5H6.2A1.2 1.2 0 0 1 5 20.5Z" />
      <path d="M5.8 17h12.4" />
      <path d="m12 17 5.5-10.5" />
      <circle cx="16.2" cy="9" r="1.1" />
    </svg>
  );
}
