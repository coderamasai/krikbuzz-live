import { color } from '../theme/tokens';

/** A ball whose seam cuts a K: one straight stitch line and one that turns. */
export function BrandMark({ size = 32 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden focusable="false">
      <circle cx="16" cy="16" r="16" fill={color.lime} />
      <path
        d="M11.5 -1V33M29 1.5L14.6 16L29 30.5"
        fill="none"
        stroke={color.midnight}
        strokeWidth="3.4"
      />
    </svg>
  );
}
