import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Typography from '@mui/material/Typography';
import { useState } from 'react';
import { visuallyHidden } from '../../components/visuallyHidden';
import { color, radius } from '../../theme/tokens';
import type { AiLine } from '../commentary/aiLines';
import { BallMark } from './OverTimeline';
import type { CommentaryEntry } from './types';

const PAGE_SIZE = 12;

interface CommentaryProps {
  entries: CommentaryEntry[];
  /** The AI commentary of a ball. Left out where there is none to show. */
  aiLineOf?: (sequence: number) => AiLine | null;
}

/** Ball-by-ball notes, newest first. Older ones are shown on request. */
export function Commentary({ entries, aiLineOf }: CommentaryProps) {
  const [shown, setShown] = useState(PAGE_SIZE);

  return (
    <>
      <Box component="ol" sx={{ listStyle: 'none', m: 0, p: 0 }}>
        {entries.slice(0, shown).map(({ id, sequence, over, ball, text }) => {
          const aiLine = aiLineOf?.(sequence) ?? null;
          return (
            <Box
              component="li"
              key={id}
              sx={{
                display: 'grid',
                gridTemplateColumns: '42px auto minmax(0, 1fr)',
                alignItems: 'start',
                gap: 1.5,
                py: 2,
                '& + &': { borderTop: 1, borderColor: 'divider' },
              }}
            >
              <Box
                component="span"
                sx={{
                  typography: 'h3',
                  lineHeight: { xs: '28px', sm: '34px' },
                  fontVariantNumeric: 'tabular-nums',
                }}
              >
                {over}
              </Box>
              <BallMark ball={ball} />
              <Box sx={{ minWidth: 0, pt: { xs: '2px', sm: '5px' } }}>
                <Typography variant="body2" sx={{ overflowWrap: 'anywhere' }}>
                  {text}
                </Typography>
                {aiLine && <AiCommentaryLine line={aiLine} over={over} />}
              </Box>
            </Box>
          );
        })}
      </Box>
      {entries.length > shown && (
        <Button
          variant="outlined"
          fullWidth
          sx={{ mt: 1 }}
          onClick={() => setShown(shown + PAGE_SIZE)}
        >
          Show earlier balls
        </Button>
      )}
    </>
  );
}

/** The AI's line under the scorer's own, marked as AI, or why there is none yet. */
function AiCommentaryLine({ line, over }: { line: AiLine; over: string }) {
  const isReady = line.status === 'ready';
  return (
    <Box
      sx={{
        display: 'grid',
        gridTemplateColumns: 'auto minmax(0, 1fr)',
        alignItems: 'baseline',
        columnGap: 1,
        mt: 1,
      }}
    >
      <Box
        component="span"
        aria-hidden
        sx={{
          px: 0.75,
          borderRadius: radius.pill,
          typography: 'label',
          fontSize: '0.6875rem',
          lineHeight: '18px',
          letterSpacing: '0.04em',
          color: isReady ? color.lime : 'text.secondary',
          bgcolor: isReady ? color.limeWash : color.raised,
        }}
      >
        AI
      </Box>
      {/* Text only: React escapes it, so a line can never become markup. */}
      <Typography
        variant="body2"
        sx={{
          overflowWrap: 'anywhere',
          color: isReady ? 'text.primary' : 'text.secondary',
          fontStyle: isReady ? 'normal' : 'italic',
        }}
      >
        <Box component="span" sx={visuallyHidden}>
          {`AI commentary on ball ${over}: `}
        </Box>
        {line.status === 'ready' && line.text}
        {line.status === 'pending' && 'Being written…'}
        {line.status === 'unavailable' && 'Not available for this ball.'}
      </Typography>
    </Box>
  );
}
