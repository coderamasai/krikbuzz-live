import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Typography from '@mui/material/Typography';
import { ASK_CANNOT_VERIFY } from '@krikbuzz/shared';
import { AlertTriangle, Database, Info, RotateCcw } from 'lucide-react';
import { BrandMark } from '../../components/BrandMark';
import { LoadingSkeleton } from '../../components/LoadingSkeleton';
import { visuallyHidden } from '../../components/visuallyHidden';
import { color, radius } from '../../theme/tokens';
import type { Exchange } from './types';

const timeOf = (iso: string) =>
  new Date(iso).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });

interface AnswerCardProps {
  exchange: Exchange;
  /** Asks the same question again. Offered when it failed. */
  onRetry?: () => void;
}

/** A question and what became of it: its answer, the wait for one, or why there is none. */
export function AnswerCard({ exchange: { question, state }, onRetry }: AnswerCardProps) {
  return (
    <Box component="article" sx={{ display: 'grid', gap: 2.5 }}>
      {/* Text only: React escapes it, so a question or an answer can never become markup. */}
      <Typography
        variant="h3"
        component="h2"
        sx={{
          justifySelf: 'end',
          maxWidth: '44ch',
          px: 2.25,
          py: 1.5,
          overflowWrap: 'anywhere',
          borderRadius: `${radius.surface} ${radius.surface} 2px ${radius.surface}`,
          bgcolor: color.raised,
        }}
      >
        <Box component="span" sx={visuallyHidden}>
          You asked:{' '}
        </Box>
        {question}
      </Typography>
      <Box sx={{ display: 'grid', gridTemplateColumns: 'auto minmax(0, 1fr)', gap: 2 }}>
        <BrandMark size={32} />
        {state.status === 'asking' && (
          <LoadingSkeleton label="the answer" variant="rows" count={2} />
        )}
        {state.status === 'answered' && <Answer text={state.text} answeredAt={state.answeredAt} />}
        {state.status === 'failed' && (
          <Box>
            <Box sx={{ display: 'flex', alignItems: 'flex-start', gap: 1.25 }}>
              <Box sx={{ color: color.live, lineHeight: 0, pt: 0.25 }}>
                <AlertTriangle size={18} aria-hidden />
              </Box>
              <Typography sx={{ maxWidth: '64ch' }}>{state.message}</Typography>
            </Box>
            {onRetry && (
              <Button
                variant="outlined"
                size="small"
                startIcon={<RotateCcw size={16} />}
                onClick={onRetry}
                sx={{ mt: 2 }}
              >
                Ask again
              </Button>
            )}
          </Box>
        )}
      </Box>
    </Box>
  );
}

function Answer({ text, answeredAt }: { text: string; answeredAt: string }) {
  // The assistant says so when the match data does not hold the answer.
  const isUnverified = text.startsWith(ASK_CANNOT_VERIFY);
  return (
    <Box>
      <Box sx={{ display: 'flex', alignItems: 'flex-start', gap: 1.25 }}>
        {isUnverified && (
          <Box sx={{ color: 'text.secondary', lineHeight: 0, pt: 0.5 }}>
            <Info size={18} aria-hidden />
          </Box>
        )}
        <Typography
          sx={{
            maxWidth: '64ch',
            fontSize: '1.0625rem',
            overflowWrap: 'anywhere',
            color: isUnverified ? 'text.secondary' : 'text.primary',
          }}
        >
          {text}
        </Typography>
      </Box>
      <Box
        sx={{
          display: 'flex',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: 1,
          mt: 2,
          pt: 1.5,
          borderTop: 1,
          borderColor: 'divider',
          color: 'text.secondary',
        }}
      >
        <Database size={16} aria-hidden />
        <Typography variant="label">
          {isUnverified ? 'Not in the match data' : 'From this match’s recorded data'} ·{' '}
          <time dateTime={answeredAt}>{timeOf(answeredAt)}</time>
        </Typography>
      </Box>
    </Box>
  );
}
