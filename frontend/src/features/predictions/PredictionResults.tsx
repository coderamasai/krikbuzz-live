import { PREDICTION_POINTS } from '@krikbuzz/shared';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Typography from '@mui/material/Typography';
import { Ban, CircleCheck, CircleDot, CircleX, type LucideIcon } from 'lucide-react';
import { useState } from 'react';
import { visuallyHidden } from '../../components/visuallyHidden';
import { color } from '../../theme/tokens';
import { plural } from '../matches/format';
import type { PredictionResult } from './types';

const SHOWN_AT_FIRST = 5;

function describePoints(points: number | null): [LucideIcon, string] {
  switch (points) {
    case null:
      return [Ban, 'Not counted'];
    case PREDICTION_POINTS.exact:
      return [CircleCheck, 'Right range'];
    case PREDICTION_POINTS.adjacent:
      return [CircleDot, 'One range off'];
    default:
      return [CircleX, 'Missed'];
  }
}

const inWords = ({ title, detail, points }: PredictionResult): string =>
  `${title}. ${detail} ${describePoints(points)[1]}${points === null ? '' : `, ${plural(points, 'point')}`}.`;

/** What has come of the user's predictions, and what each of them earned. */
export function PredictionResults({ results }: { results: PredictionResult[] }) {
  const [isExpanded, setIsExpanded] = useState(false);
  const shown = isExpanded ? results : results.slice(0, SHOWN_AT_FIRST);
  const [latest] = results;
  const [oldIds] = useState(() => new Set(results.map(({ id }) => id)));

  return (
    <>
      {/* Read out when it changes, because the list itself just grows. */}
      <Box role="status" aria-label="Latest result" sx={visuallyHidden}>
        {latest && inWords(latest)}
      </Box>
      <Box component="ol" aria-label="Your results" sx={{ listStyle: 'none', m: 0, p: 0 }}>
        {shown.map((result) => (
          <ResultRow key={result.id} result={result} isNew={!oldIds.has(result.id)} />
        ))}
      </Box>
      {shown.length < results.length && (
        <Button variant="outlined" onClick={() => setIsExpanded(true)} sx={{ mt: 2.5 }}>
          Show all {results.length} results
        </Button>
      )}
    </>
  );
}

interface ResultRowProps {
  result: PredictionResult;
  /** It arrived while the page was open. */
  isNew: boolean;
}

function ResultRow({ result: { title, detail, points }, isNew }: ResultRowProps) {
  const [Icon, verdict] = describePoints(points);
  const hasPoints = points !== null && points > 0;
  return (
    <Box
      component="li"
      sx={{
        display: 'grid',
        gridTemplateColumns: 'minmax(0, 1fr) auto',
        alignItems: 'center',
        gap: 2,
        py: 2,
        borderBottom: `1px solid ${color.line}`,
        '@keyframes arrive': { from: { backgroundColor: color.limeWash } },
        animation: hasPoints && isNew ? 'arrive 2.4s ease-out' : undefined,
      }}
    >
      <Box sx={{ minWidth: 0 }}>
        <Typography variant="h3" component="p">
          {title}
        </Typography>
        <Typography variant="body2" sx={{ mt: 0.25, color: 'text.secondary' }}>
          {detail}
        </Typography>
      </Box>
      <Box sx={{ textAlign: 'right' }}>
        {points !== null && (
          <Typography
            component="p"
            variant="score"
            sx={{ fontSize: '1.5rem', color: hasPoints ? 'primary.main' : 'text.secondary' }}
          >
            <span aria-hidden>{hasPoints ? `+${points}` : points}</span>
            <Box component="span" sx={visuallyHidden}>
              {plural(points, 'point')}
            </Box>
          </Typography>
        )}
        <Box
          sx={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 0.75,
            typography: 'label',
            color: 'text.secondary',
            whiteSpace: 'nowrap',
          }}
        >
          <Icon size={14} aria-hidden />
          {verdict}
        </Box>
      </Box>
    </Box>
  );
}
