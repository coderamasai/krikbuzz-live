import Box from '@mui/material/Box';
import Tooltip from '@mui/material/Tooltip';
import { color } from '../../theme/tokens';
import { plural } from './format';

const PLOT_HEIGHT = 168;
const TICK_HEIGHT = 18;

interface RunsPerOverProps {
  overs: { runs: number; wickets: number }[];
}

/** Runs in each over as columns. A W above a column marks an over with a wicket. */
export function RunsPerOver({ overs }: RunsPerOverProps) {
  // An even top, so that the middle gridline is a whole number too.
  const top = Math.max(6, Math.ceil(Math.max(0, ...overs.map(({ runs }) => runs)) / 6) * 6);

  return (
    <Box
      sx={{
        display: 'grid',
        gridTemplateColumns: 'auto minmax(0, 1fr)',
        columnGap: 1.5,
        pt: 5,
        typography: 'label',
        color: 'text.secondary',
        fontVariantNumeric: 'tabular-nums',
      }}
    >
      <Box
        aria-hidden
        sx={{
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          height: PLOT_HEIGHT + TICK_HEIGHT,
          my: `${-TICK_HEIGHT / 2}px`,
          lineHeight: `${TICK_HEIGHT}px`,
          textAlign: 'right',
        }}
      >
        {[top, top / 2, 0].map((tick) => (
          <span key={tick}>{tick}</span>
        ))}
      </Box>
      <Box
        component="ol"
        aria-label="Runs in each over"
        sx={{
          display: 'flex',
          height: PLOT_HEIGHT,
          m: 0,
          p: 0,
          listStyle: 'none',
          background: `linear-gradient(${color.line} 1px, transparent 1px) 0 0 / 100% 50%`,
          borderBottom: `1px solid ${color.lineStrong}`,
        }}
      >
        {overs.map(({ runs, wickets }, index) => {
          const summary = [
            `Over ${index + 1}: ${plural(runs, 'run')}`,
            ...(wickets > 0 ? [plural(wickets, 'wicket')] : []),
          ].join(', ');
          return (
            <Tooltip key={index} title={summary} placement="top" disableInteractive>
              <Box
                component="li"
                aria-label={summary}
                sx={{
                  display: 'flex',
                  flex: '1 1 0',
                  flexDirection: 'column',
                  alignItems: 'center',
                  justifyContent: 'flex-end',
                  px: '1px',
                  '&:hover': { bgcolor: color.hover },
                }}
              >
                {wickets > 0 && (
                  <Box
                    component="span"
                    aria-hidden
                    sx={{
                      display: 'grid',
                      placeItems: 'center',
                      flexShrink: 0,
                      width: 16,
                      height: 16,
                      mb: 0.5,
                      borderRadius: '50%',
                      bgcolor: color.live,
                      color: color.midnight,
                      fontSize: '0.625rem',
                      fontWeight: 800,
                    }}
                  >
                    W
                  </Box>
                )}
                <Box
                  component="span"
                  aria-hidden
                  sx={{
                    flexShrink: 0,
                    width: '100%',
                    maxWidth: 22,
                    height: `${(runs / top) * PLOT_HEIGHT}px`,
                    borderRadius: '4px 4px 0 0',
                    bgcolor: color.lime,
                  }}
                />
              </Box>
            </Tooltip>
          );
        })}
      </Box>
      <Box
        aria-hidden
        sx={{
          gridColumn: 2,
          display: 'flex',
          justifyContent: overs.length > 1 ? 'space-between' : 'center',
          pt: 1,
        }}
      >
        <span>Over 1</span>
        {overs.length > 1 && <span>Over {overs.length}</span>}
      </Box>
    </Box>
  );
}
