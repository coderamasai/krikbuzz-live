import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Typography from '@mui/material/Typography';
import { RUNS_BUCKETS, type RunsBucket } from '@krikbuzz/shared';
import { Check, CircleAlert, CircleCheck, Clock, LogIn } from 'lucide-react';
import { useId, useState, type FormEvent } from 'react';
import { Link, useLocation } from 'react-router';
import { visuallyHidden } from '../../components/visuallyHidden';
import { color, motion, radius, shadow } from '../../theme/tokens';
import type { PredictionQuestion, PredictionState } from './types';

interface PredictionCardProps {
  question: PredictionQuestion;
  state: PredictionState;
  onSubmit?: (bucket: RunsBucket) => void;
}

/** An over that has not started, with three ranges to choose from. */
export function PredictionCard({ question, state, onSubmit }: PredictionCardProps) {
  const groupName = useId();
  const [choice, setChoice] = useState<RunsBucket | null>(null);
  const isOpen = state.status === 'open';
  const chosen = 'bucket' in state ? state.bucket : isOpen ? choice : null;
  const isIn = state.status === 'submitted';
  const StateIcon = isIn ? CircleCheck : Clock;
  // Visitors come back to where they were.
  const { pathname, search } = useLocation();

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (isOpen && choice !== null) onSubmit?.(choice);
  };

  return (
    <Box
      component="form"
      onSubmit={handleSubmit}
      sx={{
        p: { xs: 2.5, md: 3.5 },
        borderRadius: radius.surface,
        border: `1px solid ${color.line}`,
        bgcolor: 'background.paper',
        boxShadow: shadow.raised,
      }}
    >
      <Box component="fieldset" sx={{ m: 0, p: 0, border: 0, minWidth: 0 }}>
        <Typography component="legend" variant="h2" sx={{ p: 0 }}>
          {question.title}
        </Typography>
        <Typography variant="body2" sx={{ mt: 1, color: 'text.secondary' }}>
          {question.context}
        </Typography>

        <Box
          sx={{
            display: 'grid',
            gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
            gap: 1.25,
            my: 3,
          }}
        >
          {RUNS_BUCKETS.map((bucket) => {
            const isChosen = bucket === chosen;
            return (
              <Box
                component="label"
                key={bucket}
                sx={{
                  position: 'relative',
                  display: 'grid',
                  placeContent: 'center',
                  justifyItems: 'center',
                  minHeight: 88,
                  borderRadius: radius.control,
                  border: `1.5px solid ${isChosen ? color.lime : color.lineStrong}`,
                  bgcolor: isChosen ? color.lime : 'transparent',
                  color: isChosen ? color.midnight : isOpen ? color.text : color.textMuted,
                  cursor: isOpen ? 'pointer' : 'default',
                  transition: `background-color ${motion.quick}, border-color ${motion.quick}`,
                  '&:hover': isOpen && !isChosen ? { bgcolor: color.raised } : undefined,
                  '&:has(:focus-visible)': {
                    outline: `2px solid ${color.lime}`,
                    outlineOffset: 3,
                  },
                }}
              >
                <Box
                  component="input"
                  type="radio"
                  name={groupName}
                  value={bucket}
                  checked={isChosen}
                  disabled={!isOpen}
                  onChange={() => setChoice(bucket)}
                  sx={visuallyHidden}
                />
                <Box component="span" sx={{ typography: 'score', fontSize: '1.5rem' }}>
                  {bucket}
                </Box>
                <Box component="span" sx={{ typography: 'label', mt: 0.5 }}>
                  runs
                </Box>
                {isChosen && isIn && (
                  <Box
                    component={Check}
                    aria-hidden
                    size={14}
                    strokeWidth={3}
                    sx={{ position: 'absolute', top: 6, right: 6 }}
                  />
                )}
              </Box>
            );
          })}
        </Box>
      </Box>

      {state.status === 'open' && state.problem && (
        <Box
          role="alert"
          sx={{
            display: 'flex',
            gap: 1.25,
            mb: 2.5,
            px: 1.75,
            py: 1.5,
            borderRadius: radius.control,
            bgcolor: color.liveWash,
            typography: 'body2',
          }}
        >
          <Box
            component={CircleAlert}
            aria-hidden
            size={18}
            sx={{ mt: 0.25, color: 'error.main', flexShrink: 0 }}
          />
          {state.problem}
        </Box>
      )}

      <Box
        sx={{
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 2,
          minHeight: 44,
        }}
      >
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, color: 'text.secondary' }}>
          <Box component={StateIcon} size={18} aria-hidden sx={{ flexShrink: 0 }} />
          <Typography variant="body2">
            {isIn ? `Your call is in. ${question.closes}` : question.closes}
          </Typography>
          {question.ballsLeft !== undefined && question.ballsLeft > 0 && (
            <BallsLeft count={question.ballsLeft} />
          )}
        </Box>
        {(isOpen || state.status === 'submitting') && (
          <Button
            type="submit"
            variant="contained"
            disabled={isOpen && choice === null}
            loading={state.status === 'submitting'}
            sx={{ flexGrow: { xs: 1, sm: 0 } }}
          >
            Submit prediction
          </Button>
        )}
        {state.status === 'guest' && (
          <Button
            component={Link}
            to="/login"
            state={{ from: `${pathname}${search}` }}
            variant="contained"
            startIcon={<LogIn size={18} />}
            sx={{ flexGrow: { xs: 1, sm: 0 } }}
          >
            Log in to predict
          </Button>
        )}
      </Box>
    </Box>
  );
}

/** The over before this one as six dots. Those still to be bowled are lit. */
function BallsLeft({ count }: { count: number }) {
  return (
    <Box component="span" aria-hidden sx={{ display: 'inline-flex', gap: 0.5, ml: 0.5 }}>
      {Array.from({ length: 6 }, (_, index) => (
        <Box
          component="span"
          key={index}
          sx={{
            width: 7,
            height: 7,
            borderRadius: radius.pill,
            bgcolor: index < 6 - count ? color.lineStrong : color.lime,
            transition: `background-color ${motion.gentle}`,
          }}
        />
      ))}
    </Box>
  );
}
