import Box from '@mui/material/Box';
import { visuallyHidden } from '../../components/visuallyHidden';
import { color } from '../../theme/tokens';

interface PlayerStatRowProps {
  name: string;
  /** A line under the name, such as how the batter got out. */
  detail?: string;
  values: (string | number)[];
  /** Position in `values` of the figure that matters most. */
  keyValue: number;
  /** Says why the player is highlighted, such as "on strike". */
  activeLabel?: string;
}

/** One player in a batting or bowling table. */
export function PlayerStatRow({ name, detail, values, keyValue, activeLabel }: PlayerStatRowProps) {
  return (
    <tr>
      <Box component="th" scope="row" sx={{ fontWeight: 600, textAlign: 'left' }}>
        {name}
        {activeLabel && (
          <>
            <Box
              component="span"
              aria-hidden
              sx={{
                display: 'inline-block',
                width: 7,
                height: 7,
                ml: 1,
                mb: '2px',
                borderRadius: '50%',
                bgcolor: color.lime,
              }}
            />
            <Box component="span" sx={visuallyHidden}>
              {` (${activeLabel})`}
            </Box>
          </>
        )}
        {detail && (
          <Box
            component="span"
            sx={{ display: 'block', typography: 'label', color: 'text.secondary' }}
          >
            {detail}
          </Box>
        )}
      </Box>
      {values.map((value, index) => (
        <Box
          component="td"
          key={index}
          sx={
            index === keyValue
              ? { fontWeight: 700, color: 'text.primary' }
              : { color: 'text.secondary' }
          }
        >
          {value}
        </Box>
      ))}
    </tr>
  );
}
