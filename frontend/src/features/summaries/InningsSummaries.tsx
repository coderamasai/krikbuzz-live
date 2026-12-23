import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Skeleton from '@mui/material/Skeleton';
import Typography from '@mui/material/Typography';
import { RotateCw, Sparkles } from 'lucide-react';
import { useId } from 'react';
import { Section } from '../../components/Section';
import { visuallyHidden } from '../../components/visuallyHidden';
import { color, radius, shadow } from '../../theme/tokens';
import { describeScore, formatOvers, formatScore } from '../matches/format';
import type { SummaryCard, SummaryState } from './summaryCards';

/** The AI summary of each innings that is over, the latest first. */
export function InningsSummaries({ cards }: { cards: readonly SummaryCard[] }) {
  if (cards.length === 0) return null;
  return (
    <Box sx={{ pb: { xs: 6, md: 7 } }}>
      <Section title={cards.length === 1 ? 'Innings summary' : 'Innings summaries'}>
        <Box sx={{ display: 'grid', gap: 3, pt: 3 }}>
          {cards.map((card) => (
            <InningsSummaryCard key={card.inningsId} card={card} />
          ))}
        </Box>
      </Section>
    </Box>
  );
}

export function InningsSummaryCard({ card }: { card: SummaryCard }) {
  const { team, innings, score, summary } = card;
  const headingId = useId();
  const title = `${team}, ${innings.toLowerCase()}`;

  return (
    <Box
      component="article"
      aria-labelledby={headingId}
      sx={{
        minWidth: 0,
        p: { xs: 2.5, sm: 3, md: 4 },
        bgcolor: color.surface,
        border: 1,
        borderColor: 'divider',
        borderRadius: radius.surface,
        boxShadow: shadow.raised,
      }}
    >
      <Box
        sx={{
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'flex-end',
          justifyContent: 'space-between',
          columnGap: 3,
          rowGap: 1.5,
        }}
      >
        <Box sx={{ minWidth: 0 }}>
          <AiMark isReady={summary.status === 'ready'} />
          <Typography
            id={headingId}
            component="h3"
            variant="h3"
            sx={{ mt: 1.25, overflowWrap: 'anywhere' }}
          >
            {team}
            <Box component="span" sx={{ color: 'text.secondary', fontWeight: 500 }}>
              {` · ${innings}`}
            </Box>
          </Typography>
        </Box>
        <Box sx={{ textAlign: { sm: 'right' } }}>
          <Typography component="p" sx={visuallyHidden}>
            {`Final score: ${describeScore(score)}`}
          </Typography>
          <Box aria-hidden sx={{ display: 'flex', alignItems: 'baseline', gap: 1 }}>
            <Typography component="span" variant="score" sx={{ fontSize: '1.75rem' }}>
              {formatScore(score)}
            </Typography>
            <Typography component="span" variant="label" sx={{ color: 'text.secondary' }}>
              {score.wickets === 10 ? 'all out, ' : ''}
              {formatOvers(score.balls)} ov
            </Typography>
          </Box>
        </Box>
      </Box>
      <Announcement title={title} summary={summary} />
      <SummaryBody summary={summary} />
    </Box>
  );
}

/** Says that the text was written by AI, in words as well as in colour. */
function AiMark({ isReady }: { isReady: boolean }) {
  return (
    <Box
      component="p"
      sx={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 0.75,
        m: 0,
        px: 1,
        py: 0.25,
        borderRadius: radius.pill,
        typography: 'label',
        fontSize: '0.75rem',
        letterSpacing: '0.04em',
        color: isReady ? color.lime : 'text.secondary',
        bgcolor: isReady ? color.limeWash : color.raised,
      }}
    >
      <Sparkles size={14} aria-hidden />
      AI summary
    </Box>
  );
}

/** Tells screen readers when the summary of an innings has been settled. */
function Announcement({ title, summary }: { title: string; summary: SummaryState }) {
  const text = {
    loading: '',
    pending: `The AI summary of ${title} is being written.`,
    ready: `The AI summary of ${title} is ready: three highlights.`,
    unavailable: `There is no AI summary of ${title}.`,
    error: `The AI summary of ${title} could not be loaded.`,
  }[summary.status];
  return (
    <Box role="status" sx={visuallyHidden}>
      {text}
    </Box>
  );
}

function SummaryBody({ summary }: { summary: SummaryState }) {
  switch (summary.status) {
    case 'ready':
      return (
        <>
          <Box
            component="ol"
            // Without bullets, some screen readers stop treating a list as one.
            role="list"
            sx={{
              listStyle: 'none',
              m: 0,
              p: 0,
              mt: { xs: 2, md: 3 },
              display: 'grid',
              gridTemplateColumns: { md: 'repeat(3, minmax(0, 1fr))' },
              columnGap: 3,
            }}
          >
            {summary.highlights.map(({ title, description }, index) => (
              <Box
                component="li"
                key={index}
                sx={{
                  display: 'grid',
                  gridTemplateColumns: 'auto minmax(0, 1fr)',
                  alignItems: 'baseline',
                  columnGap: 1.5,
                  minWidth: 0,
                  py: { xs: 2, md: 0.5 },
                  // Whole values: a responsive width alone would reset the colour to the text's.
                  borderTop: { xs: `1px solid ${color.line}`, md: 'none' },
                  '& + &': { borderLeft: { md: `1px solid ${color.line}` }, pl: { md: 3 } },
                }}
              >
                <Box
                  component="span"
                  aria-hidden
                  sx={{
                    typography: 'score',
                    fontSize: '1.25rem',
                    lineHeight: 1,
                    color: color.lime,
                    fontVariantNumeric: 'tabular-nums',
                  }}
                >
                  {index + 1}
                </Box>
                {/* Text only: React escapes it, so a highlight can never become markup. */}
                <Box sx={{ minWidth: 0 }}>
                  <Typography
                    component="p"
                    sx={{ fontWeight: 600, lineHeight: 1.35, overflowWrap: 'anywhere' }}
                  >
                    {title}
                  </Typography>
                  <Typography
                    variant="body2"
                    sx={{ mt: 0.5, color: 'text.secondary', overflowWrap: 'anywhere' }}
                  >
                    {description}
                  </Typography>
                </Box>
              </Box>
            ))}
          </Box>
          <Typography
            variant="label"
            component="p"
            sx={{ mt: { xs: 1, md: 3 }, color: 'text.secondary' }}
          >
            Written by AI from the scorecard of this innings, and checked against it.
          </Typography>
        </>
      );
    case 'pending':
    case 'loading':
      return (
        <Box sx={{ mt: { xs: 2, md: 3 } }}>
          <Typography variant="body2" sx={{ color: 'text.secondary' }}>
            {summary.status === 'pending'
              ? 'Writing three highlights from the scorecard…'
              : 'Loading the summary…'}
          </Typography>
          <Box
            aria-hidden
            sx={{
              display: 'grid',
              gridTemplateColumns: { md: 'repeat(3, minmax(0, 1fr))' },
              gap: { xs: 1.5, md: 3 },
              mt: 2,
            }}
          >
            {[0, 1, 2].map((item) => (
              <Skeleton key={item} variant="rounded" height={56} />
            ))}
          </Box>
        </Box>
      );
    case 'unavailable':
      return (
        <Typography variant="body2" sx={{ mt: { xs: 2, md: 3 }, color: 'text.secondary' }}>
          No AI summary is available for this innings. Every figure is in the scorecard.
        </Typography>
      );
    case 'error':
      return (
        <Box
          sx={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            gap: 2,
            mt: { xs: 2, md: 3 },
          }}
        >
          <Typography variant="body2" sx={{ color: 'text.secondary' }}>
            The summary couldn’t be loaded.
          </Typography>
          <Button
            variant="outlined"
            size="small"
            startIcon={<RotateCw size={16} aria-hidden />}
            onClick={summary.onRetry}
          >
            Try again
          </Button>
        </Box>
      );
  }
}
