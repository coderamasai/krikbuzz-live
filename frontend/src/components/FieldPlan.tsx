import Box from '@mui/material/Box';
import type { SxProps, Theme } from '@mui/material/styles';
import { color } from '../theme/tokens';

/** Distances in metres, from the Laws of Cricket. The view is centred on the pitch. */
const BOUNDARY_RADIUS = 70;
const PITCH_LENGTH = 20.12;
const PITCH_WIDTH = 3.05;
const INNER_CIRCLE_RADIUS = 27.43;
const POPPING_CREASE_OFFSET = 1.22;
const CREASE_HALF_WIDTH = 1.83;

const STUMPS_Y = PITCH_LENGTH / 2;
const POPPING_CREASE_Y = STUMPS_Y - POPPING_CREASE_OFFSET;

/** Decorative line drawing of a cricket field, seen from above and to scale. */
export function FieldPlan({ sx }: { sx?: SxProps<Theme> }) {
  const r = INNER_CIRCLE_RADIUS;

  return (
    <Box component="svg" viewBox="-72 -72 144 144" aria-hidden sx={sx}>
      <g fill="none" stroke={color.text}>
        <circle r={BOUNDARY_RADIUS} strokeOpacity="0.35" strokeWidth="0.5" />
        <path
          d={`M${-r} ${-STUMPS_Y} A${r} ${r} 0 0 1 ${r} ${-STUMPS_Y} V${STUMPS_Y} A${r} ${r} 0 0 1 ${-r} ${STUMPS_Y} Z`}
          strokeOpacity="0.35"
          strokeWidth="0.4"
          strokeDasharray="1.8 1.8"
        />
      </g>
      <rect
        x={-PITCH_WIDTH / 2}
        y={-STUMPS_Y - POPPING_CREASE_OFFSET}
        width={PITCH_WIDTH}
        height={PITCH_LENGTH + POPPING_CREASE_OFFSET * 2}
        fill={color.lime}
      />
      <path
        d={`M${-CREASE_HALF_WIDTH} ${-POPPING_CREASE_Y} H${CREASE_HALF_WIDTH} M${-CREASE_HALF_WIDTH} ${POPPING_CREASE_Y} H${CREASE_HALF_WIDTH}`}
        stroke={color.midnight}
        strokeWidth="0.4"
      />
    </Box>
  );
}
