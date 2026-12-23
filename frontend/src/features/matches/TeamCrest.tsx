import { useId } from 'react';
import { color, font } from '../../theme/tokens';

const SHIELD = 'M4 5H44V28C44 39 35 45 24 50C13 45 4 39 4 28Z';

/** Heraldic divisions, so that two teams differ by more than their letters. */
const DIVISIONS = [
  'M24 0V52H48V0Z',
  'M0 0H48V17H0Z',
  'M0 52L48 0V52Z',
  'M16 0H32V52H16Z',
  'M0 14L24 34L48 14V26L24 46L0 26Z',
  'M0 0H24V26H48V52H24V26H0Z',
];

/** A neutral crest drawn from a team's code. Stands in for club logos, which need a licence. */
export function TeamCrest({ code, size }: { code: string; size: number }) {
  const id = useId();
  const seed = [...code].reduce((sum, letter) => sum * 7 + letter.charCodeAt(0), 0);

  return (
    <svg width={size} height={(size * 52) / 48} viewBox="0 0 48 52" aria-hidden focusable="false">
      <clipPath id={id}>
        <path d={SHIELD} />
      </clipPath>
      <path d={SHIELD} fill={color.raised} />
      <path d={DIVISIONS[seed % DIVISIONS.length]} fill="#34474e" clipPath={`url(#${id})`} />
      <path d={SHIELD} fill="none" stroke={color.lineStrong} strokeWidth="1.5" />
      <text
        x="24"
        y="30"
        textAnchor="middle"
        fill={color.text}
        fontFamily={font.display}
        fontWeight="760"
        fontSize="13.5"
      >
        {code}
      </text>
    </svg>
  );
}
